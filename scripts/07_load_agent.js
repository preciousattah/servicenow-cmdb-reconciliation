/*
 * Tamberline Retail Group - Project 3 - Script 7: LOAD THE AGENT'S ROWS
 *
 * Sends every waiting row of the endpoint scan through the identification engine, as the agent.
 * The engine decides two things for each row:
 *   1. which device this is (or that it is new)
 *   2. field by field, whether the agent is allowed to write - using the reconciliation rules
 * The script sends EVERYTHING the agent says, including its location. It is the rules, not the
 * script, that keep the register's location. The engine's answer is written back on every row.
 *
 * Oldest report first, so when a machine is registered twice its newest report has the last word.
 * It refuses to run until script 06 has been run. Safe to run again: finished rows are skipped.
 *
 * Where to run: All > System Definition > Scripts - Background  (scope: global)
 */
(function () {
    var STAGING = 'u_tmb_endpoint_scan';
    var COMPANY = 'Tamberline Retail Group';
    var SOURCE = 'Other Automated';
    var CLASS = 'cmdb_ci_computer';
    var RULE_TABLE = 'cmdb_reconciliation_definition';
    var HISTORY_TABLE = 'cmdb_datasource_last_update';
    var TIME_BUDGET_SECONDS = 150;
    var RETRY_ERRORS = false;   // set to true to send rows that ended in "error" again
    var COLUMNS = ['agent_id', 'device_name', 'serial', 'vendor', 'model', 'chassis', 'os_name', 'os_build', 'ip', 'mac',
        'cpu_cores', 'ram_mb', 'disk_gb', 'site_code', 'agent_version', 'last_checkin'];

    function log(msg) { gs.info('[TMB] ' + msg); }
    function pad(value, width) { value = value + ''; while (value.length < width) value += ' '; return value; }

    // ---- helpers:start (plain JavaScript, no ServiceNow calls) ----
    function text(v) { if (v == null) return ''; return v + ''; }
    function trim(v) { return text(v).replace(/^\s+/, '').replace(/\s+$/, ''); }
    function lower(v) { return trim(v).toLowerCase(); }
    function has(map, key) { return Object.prototype.hasOwnProperty.call(map, key); }
    function cleanSerial(v) {
        var s = trim(v);
        if (s == '') return '';
        if (/^vmware-/i.test(s)) return 'VMware-' + s.substring(7).toLowerCase();
        return s.toUpperCase();
    }
    function cleanHost(v) {
        var s = lower(v);
        var dot = s.indexOf('.');
        if (dot > 0) s = s.substring(0, dot);
        return s;
    }
    function cleanMac(v) {
        var hex = text(v).replace(/[^0-9a-fA-F]/g, '').toUpperCase();
        if (hex.length != 12) return '';
        var out = [];
        for (var i = 0; i < 12; i += 2) out.push(hex.substring(i, i + 2));
        return out.join(':');
    }
    function cleanNumber(v) { var s = trim(v); if (/^\d+$/.test(s)) return s; return ''; }
    var SITES = {
        'HQ': 'Tamberline HQ - Manchester', 'LDS-DC1': 'Tamberline Data Centre - Leeds', 'BHM-DIST': 'Tamberline Distribution Centre - Birmingham',
        'STR-MAN': 'Tamberline Store - Manchester', 'STR-LEE': 'Tamberline Store - Leeds', 'STR-BIR': 'Tamberline Store - Birmingham',
        'STR-LIV': 'Tamberline Store - Liverpool', 'STR-SHE': 'Tamberline Store - Sheffield', 'STR-BRI': 'Tamberline Store - Bristol',
        'STR-NEW': 'Tamberline Store - Newcastle', 'STR-NOT': 'Tamberline Store - Nottingham', 'STR-GLA': 'Tamberline Store - Glasgow',
        'STR-EDI': 'Tamberline Store - Edinburgh', 'STR-CAR': 'Tamberline Store - Cardiff', 'STR-LON': 'Tamberline Store - London'
    };
    function siteName(code) { var k = trim(code).toUpperCase(); if (has(SITES, k)) return SITES[k]; return ''; }
    var MAKERS = [['hpe', 'HPE'], ['hewlett', 'HP'], ['hp', 'HP'], ['dell', 'Dell'], ['lenovo', 'Lenovo'], ['apple', 'Apple'],
        ['toshiba', 'Toshiba'], ['ncr', 'NCR'], ['vmware', 'VMware']];
    function cleanMaker(v) {
        var s = lower(v);
        for (var i = 0; i < MAKERS.length; i++) { if (s.indexOf(MAKERS[i][0]) > -1) return MAKERS[i][1]; }
        return '';
    }
    // What kind of device the agent says it is. Only used for devices the register has never listed.
    var KINDS = { 'notebook': 'Laptop', 'desktop': 'Desktop', 'all in one': 'POS terminal', 'rack mount chassis': 'Server', 'virtual machine': 'Server' };
    function kindFor(chassis) { var k = lower(chassis); if (has(KINDS, k)) return KINDS[k]; return ''; }
    function classFor(kind, osName) {
        if (kind == 'Server') {
            var o = lower(osName);
            if (o == 'linux') return 'cmdb_ci_linux_server';
            if (o == 'windows') return 'cmdb_ci_win_server';
            return 'cmdb_ci_server';
        }
        return 'cmdb_ci_computer';
    }
    // ---- helpers:end ----

    // ---------------------------------------------------------------- setup
    var haveEngine = false;
    if (typeof sn_cmdb != 'undefined') { if (typeof sn_cmdb.IdentificationEngine != 'undefined') haveEngine = true; }
    if (!haveEngine) { gs.error('[TMB] The identification engine is not available on this instance.'); return; }

    var company = new GlideRecord('core_company');
    if (!company.get('name', COMPANY)) { gs.error('[TMB] Company not found - Projects 1 and 2 must be in place first.'); return; }
    var companyId = company.getUniqueValue();

    var probe = new GlideRecord(STAGING);
    if (!probe.isValid()) { gs.error('[TMB] Staging table ' + STAGING + ' does not exist. Do guide Step 3 first.'); return; }
    var sets = new GlideRecord('sys_import_set');
    sets.addQuery('table_name', STAGING);
    sets.orderByDesc('sys_created_on');
    sets.query();
    if (!sets.next()) { gs.error('[TMB] Nothing has been loaded into ' + STAGING + ' yet.'); return; }
    var setId = sets.getUniqueValue();

    var rules = new GlideRecord(RULE_TABLE);
    rules.addQuery('applies_to', CLASS);
    rules.addQuery('active', true);
    rules.query();
    if (rules.getRowCount() != 4) { gs.error('[TMB] STOPPED. Nothing was loaded. Expected 4 active rules for computers but found ' + rules.getRowCount() + '. Run script 04 first.'); return; }

    var started = new Date().getTime();

    // ---------------------------------------------------------------- what the CMDB holds
    var cis = [], bySerial = {}, byName = {}, i, c;
    function remember(item) {
        cis.push(item);
        if (item.serial != '') bySerial['_' + item.serial.toUpperCase()] = cis.length - 1;
        if (item.name != '') byName['_' + item.name] = cis.length - 1;
    }
    var ci = new GlideRecord(CLASS);
    ci.addQuery('company', companyId);
    ci.query();
    while (ci.next()) {
        remember({ id: ci.getUniqueValue(), cls: text(ci.getValue('sys_class_name')), name: lower(ci.getValue('name')),
            serial: cleanSerial(ci.getValue('serial_number')), location: text(ci.getValue('location')) });
    }

    // ---------------------------------------------------------------- the trap from script 05
    // A location with no note about who wrote it can be overwritten by the agent. Refuse to run while any exists.
    var noted = {};
    var h = new GlideRecord(HISTORY_TABLE);
    h.addQuery('attribute', 'location');
    h.query();
    while (h.next()) noted[text(h.getValue('record'))] = true;
    var unprotected = 0;
    for (i = 0; i < cis.length; i++) { if (cis[i].location != '') { if (!has(noted, cis[i].id)) unprotected++; } }
    if (unprotected > 0) {
        gs.error('[TMB] STOPPED. Nothing was loaded. ' + unprotected + ' computer(s) have a location the engine cannot protect yet. Run script 06 first.');
        return;
    }

    // ---------------------------------------------------------------- read the staging rows
    var rows = [];
    var gr = new GlideRecord(STAGING);
    gr.addQuery('sys_import_set', setId);
    gr.orderBy('sys_import_row');
    gr.query();
    while (gr.next()) {
        var row = { sysId: gr.getUniqueValue(), state: text(gr.getValue('sys_import_state')), order: rows.length };
        for (c = 0; c < COLUMNS.length; c++) row[COLUMNS[c]] = trim(gr.getValue('u_' + COLUMNS[c]));
        row.name = cleanHost(row.device_name);
        row.serialClean = cleanSerial(row.serial);
        row.macClean = cleanMac(row.mac);
        rows.push(row);
    }
    var DONE = { inserted: 1, updated: 1, ignored: 1, error: 1 };
    function isWaiting(state) {
        if (!has(DONE, state)) return true;
        if (state == 'error') return RETRY_ERRORS;
        return false;
    }
    var pending = [];
    for (i = 0; i < rows.length; i++) { if (isWaiting(rows[i].state)) pending.push(rows[i]); }

    log('================ TAMBERLINE: LOADING THE AGENT\'S ROWS ================');
    log('Import set ' + sets.getDisplayValue('number') + ': ' + rows.length + ' rows, ' + pending.length + ' still waiting.');
    if (pending.length == 0) { log('RESULT: nothing to do. Every row has already been handled. Run script 08 to check the result.'); return; }

    // Oldest report first, so the newest report for a machine is applied last.
    pending.sort(function (a, b) {
        if (a.last_checkin < b.last_checkin) return -1;
        if (a.last_checkin > b.last_checkin) return 1;
        return a.order - b.order;
    });

    // ---------------------------------------------------------------- safety check
    // Stop if a device that is NOT Tamberline's already uses one of these names, serial numbers or MAC addresses.
    function clashes(field, wanted) {
        var found = [], chunk = [], n;
        function ask() {
            if (chunk.length == 0) return;
            var other = new GlideRecord('cmdb_ci_hardware');
            other.addQuery(field, 'IN', chunk.join(','));
            other.addQuery('company', '!=', companyId);
            other.query();
            while (other.next()) found.push(other.getValue(field) + ' (' + other.getValue('sys_class_name') + ')');
            chunk = [];
        }
        for (n = 0; n < wanted.length; n++) {
            if (wanted[n].indexOf(',') == -1) chunk.push(wanted[n]);
            if (chunk.length == 100) ask();
        }
        ask();
        return found;
    }
    var names = [], serials = [], macs = [];
    for (i = 0; i < pending.length; i++) {
        if (pending[i].name != '') names.push(pending[i].name);
        if (pending[i].serialClean != '') serials.push(pending[i].serialClean);
        if (pending[i].macClean != '') macs.push(pending[i].macClean);
    }
    var clash = clashes('name', names).concat(clashes('serial_number', serials)).concat(clashes('mac_address', macs));
    if (clash.length > 0) {
        gs.error('[TMB] STOPPED. Nothing was loaded. ' + clash.length + ' device(s) that do not belong to Tamberline already use a name, ' +
            'serial number or MAC address from the file: ' + clash.slice(0, 10).join('; '));
        return;
    }

    // ---------------------------------------------------------------- reference records
    function idByName(table, name) {
        var ref = new GlideRecord(table);
        if (ref.get('name', name)) return ref.getUniqueValue();
        return '';
    }
    var locationIds = {}, makerIds = {};
    var MAKER_NAMES = {
        'Dell': ['Dell Inc.', 'Dell'], 'Lenovo': ['Lenovo'], 'HP': ['HP', 'Hewlett-Packard', 'HP Inc.'], 'Apple': ['Apple', 'Apple Inc.'],
        'Toshiba': ['Toshiba'], 'NCR': ['NCR'], 'VMware': ['VMware', 'VMware, Inc.'], 'HPE': ['Hewlett Packard Enterprise', 'HPE']
    };
    function locationId(name) {
        if (name == '') return '';
        if (!has(locationIds, name)) locationIds[name] = idByName('cmn_location', name);
        return locationIds[name];
    }
    // The makers already exist from Project 2. An unknown maker is left out, never created here.
    function makerId(maker) {
        if (maker == '') return '';
        if (has(makerIds, maker)) return makerIds[maker];
        var id = '', tries = MAKER_NAMES[maker], t;
        for (t = 0; t < tries.length; t++) { if (id == '') id = idByName('core_company', tries[t]); }
        makerIds[maker] = id;
        return id;
    }

    // Which device do I expect this row to be? (-1 = a new one)
    function expected(row) {
        if (row.serialClean != '') { if (has(bySerial, '_' + row.serialClean.toUpperCase())) return bySerial['_' + row.serialClean.toUpperCase()]; }
        if (has(byName, '_' + row.name)) return byName['_' + row.name];
        return -1;
    }
    function build(row, at) {
        var kind = kindFor(row.chassis);
        var cls = at == -1 ? classFor(kind, row.os_name) : cis[at].cls;
        var values = { name: row.name, company: companyId };
        function put(field, value) { if (value != '') values[field] = value; }
        put('serial_number', row.serialClean);
        put('manufacturer', makerId(cleanMaker(row.vendor)));
        put('model_number', row.model);
        put('os', row.os_name);
        put('os_version', row.os_build);
        put('ip_address', row.ip);
        put('mac_address', row.macClean);
        put('ram', cleanNumber(row.ram_mb));
        put('cpu_core_count', cleanNumber(row.cpu_cores));
        put('disk_space', cleanNumber(row.disk_gb));
        put('location', locationId(siteName(row.site_code)));
        put('short_description', kind);
        return JSON.stringify({ items: [{ className: cls, values: values }] });
    }
    function firstItem(raw) {
        var answer = JSON.parse(raw);
        if (answer) { if (answer.items) { if (answer.items.length > 0) return answer.items[0]; } }
        return null;
    }

    // ---------------------------------------------------------------- dry run: does the engine see the same devices I do?
    // identifyCI asks the engine "which device is this?" without writing anything.
    var canAsk = false, surprises = [];
    try {
        var trial = firstItem(sn_cmdb.IdentificationEngine.identifyCI(build(pending[0], expected(pending[0]))));
        if (trial != null) { if (text(trial.operation) != '') canAsk = true; }
    } catch (e0) { canAsk = false; }
    if (canAsk) {
        for (i = 0; i < pending.length; i++) {
            if (pending[i].name != '') {
                var at0 = expected(pending[i]);
                var guess = firstItem(sn_cmdb.IdentificationEngine.identifyCI(build(pending[i], at0)));
                var gOp = guess == null ? 'no answer' : text(guess.operation), gId = guess == null ? '' : text(guess.sysId);
                var agree = true;
                if (at0 == -1) { if (gOp != 'INSERT') agree = false; }
                else {
                    if (gOp == 'INSERT') agree = false;
                    if (gId != cis[at0].id) agree = false;
                }
                if (!agree) surprises.push(pending[i].name + ' (I expected ' + (at0 == -1 ? 'a new device' : cis[at0].name) + ', the engine says ' + gOp + ')');
            }
        }
        if (surprises.length > 0) {
            gs.error('[TMB] STOPPED. Nothing was loaded. For ' + surprises.length + ' row(s) the engine would pick a different device than expected: ' +
                surprises.slice(0, 10).join('; ') + '. Send me this line.');
            return;
        }
        log('Dry run: for all ' + pending.length + ' waiting rows the engine picks the device I expected.');
    } else {
        log('Dry run not available on this instance. Each row is checked as it is loaded instead.');
    }

    // ---------------------------------------------------------------- load
    var count = { inserted: 0, updated: 0, unchanged: 0, error: 0, done: 0 };
    var matchedOn = {}, refused = {}, keptLocation = {}, renamed = {}, serialFilled = {}, stoppedForTime = false, halted = '';
    function note(map, key) { map[key] = (has(map, key) ? map[key] : 0) + 1; }
    function size(map) { var n = 0; for (var k in map) { if (has(map, k)) n++; } return n; }
    function finish(rowId, state, targetId, targetTable, comment) {
        var stage = new GlideRecord(STAGING);
        if (!stage.get(rowId)) return;
        stage.setValue('sys_import_state', state);
        if (stage.isValidField('sys_import_state_comment')) stage.setValue('sys_import_state_comment', comment.substring(0, 250));
        if (targetId != '') {
            if (stage.isValidField('sys_target_table')) stage.setValue('sys_target_table', targetTable);
            if (stage.isValidField('sys_target_sys_id')) stage.setValue('sys_target_sys_id', targetId);
        }
        stage.setWorkflow(false);
        stage.update();
    }

    for (i = 0; i < pending.length; i++) {
        if ((new Date().getTime() - started) / 1000 > TIME_BUDGET_SECONDS) { stoppedForTime = true; break; }
        var row = pending[i];
        count.done++;
        if (row.name == '') { count.error++; finish(row.sysId, 'error', '', '', 'no device name'); }
        else {
            var at = expected(row);
            var item = null, problem = '';
            try { item = firstItem(sn_cmdb.IdentificationEngine.createOrUpdateCI(SOURCE, build(row, at))); } catch (e) { problem = 'engine error: ' + e; }
            if (item == null) { if (problem == '') problem = 'the engine gave no answer'; }
            else if (item.errors) { if (item.errors.length > 0) problem = text(item.errors[0].error) + ' ' + text(item.errors[0].message); }

            if (problem != '') { count.error++; finish(row.sysId, 'error', '', '', problem); }
            else {
                var op = text(item.operation), id = text(item.sysId), how = '', a, masked = {}, m;
                if (item.identificationAttempts) {
                    for (a = 0; a < item.identificationAttempts.length; a++) {
                        if (item.identificationAttempts[a].attemptResult == 'MATCHED') how = text(item.identificationAttempts[a].attributes);
                    }
                }
                if (item.maskedAttributes) {
                    for (m = 0; m < item.maskedAttributes.length; m++) { masked[text(item.maskedAttributes[m])] = true; note(refused, text(item.maskedAttributes[m])); }
                }
                var site = siteName(row.site_code);
                if (op == 'INSERT') {
                    count.inserted++;
                    if (at != -1) halted = row.name + ': the engine created a NEW device although ' + cis[at].name + ' exists';
                    remember({ id: id, cls: classFor(kindFor(row.chassis), row.os_name), name: row.name, serial: row.serialClean, location: locationId(site) });
                    finish(row.sysId, 'inserted', id, classFor(kindFor(row.chassis), row.os_name),
                        'New device, known only to the agent.' + (has(masked, 'location') ? '' : ' Location taken from the agent: ' + site + '.'));
                } else {
                    if (how == '') how = 'unknown';
                    note(matchedOn, how);
                    var comment = '';
                    if (at == -1) halted = row.name + ': the engine matched an existing device although I expected a new one';
                    else {
                        var known = cis[at];
                        if (id != known.id) halted = row.name + ': the engine matched a different device than ' + known.name;
                        if (known.name != row.name) { renamed[known.id] = true; comment += ' Renamed from ' + known.name + '.'; known.name = row.name; byName['_' + row.name] = at; }
                        if (known.serial == '') { if (row.serialClean != '') { serialFilled[known.id] = true; comment += ' Serial number filled in.'; known.serial = row.serialClean; bySerial['_' + row.serialClean.toUpperCase()] = at; } }
                        var siteId = locationId(site);
                        if (siteId != '') {
                            if (known.location != siteId) {
                                if (has(masked, 'location')) { keptLocation[known.id] = true; comment += ' The agent saw it at ' + site + '; the register\'s location was kept.'; }
                                else comment += ' LOCATION CHANGED to ' + site + '.';
                            }
                        }
                    }
                    if (op == 'UPDATE') { count.updated++; finish(row.sysId, 'updated', id, at == -1 ? '' : cis[at].cls, 'Matched an existing device and updated it.' + comment); }
                    else { count.unchanged++; finish(row.sysId, 'ignored', id, at == -1 ? '' : cis[at].cls, 'Matched an existing device; nothing to change (' + op + ').' + comment); }
                }
            }
        }
        if (halted != '') break;
    }

    // ---------------------------------------------------------------- report
    var k, W = 52;
    log('---- This run ----');
    log(pad('Rows handled', W) + count.done);
    log(pad('New devices created', W) + count.inserted);
    log(pad('Matched an existing device, updated it', W) + count.updated);
    log(pad('Matched an existing device, no change', W) + count.unchanged);
    log(pad('Rows with an error', W) + count.error);
    for (k in matchedOn) { if (has(matchedOn, k)) log(pad('     matched on ' + k + ' ', W) + matchedOn[k]); }
    log('---- What the rules did (devices) ----');
    log(pad('Location kept as the register has it', W) + size(keptLocation) + '   (the agent saw the device somewhere else)');
    log(pad('Renamed to the agent\'s name', W) + size(renamed));
    log(pad('Serial number filled in', W) + size(serialFilled));
    log('---- Fields the engine did not let the agent write (rows) ----');
    var any = false;
    for (k in refused) { if (has(refused, k)) { any = true; log(pad('     ' + k, W) + refused[k]); } }
    if (!any) log('     none reported');
    else log('     (a field is listed whenever the agent is not first in line for it, even if it agreed with the register)');

    log('---- All rows of this import set so far ----');
    var total = new GlideAggregate(STAGING);
    total.addQuery('sys_import_set', setId);
    total.addAggregate('COUNT', 'sys_import_state');
    total.groupBy('sys_import_state');
    total.query();
    var waiting = 0;
    while (total.next()) {
        log(pad('     ' + total.getValue('sys_import_state'), W) + total.getAggregate('COUNT', 'sys_import_state'));
        if (!has(DONE, text(total.getValue('sys_import_state')))) waiting += parseInt(total.getAggregate('COUNT', 'sys_import_state'), 10);
    }
    if (halted != '') { gs.error('[TMB] STOPPED after ' + count.done + ' row(s). ' + halted + '. Do not run it again. Send me this output.'); return; }
    if (waiting > 0) log('RESULT: NOT FINISHED. ' + waiting + ' rows are still waiting' + (stoppedForTime ? ' (stopped to stay inside the time limit)' : '') + '. Run this script again.');
    else log('RESULT: FINISHED. Every row has been handled. Now run script 08 to check the result.');
})();
