/*
 * Tamberline Retail Group - Project 3 - Script 6: THE REGISTER SPEAKS AGAIN
 *
 * The test in script 05 showed a trap. Your devices were loaded BEFORE the rules existed, so the
 * engine holds no note saying "the register wrote this location". Without that note it lets the
 * agent overwrite the location. Sending the register's value again, unchanged, creates the note.
 *
 * For every Tamberline computer and server this script sends the location and type the CMDB
 * already holds, back through the engine, as the register. No value changes. Afterwards the engine
 * knows those values belong to the register and will protect them.
 *
 * Safe to run again: devices that already have the note are skipped. If it stops for time, run it again.
 * Where to run: All > System Definition > Scripts - Background  (scope: global)
 */
(function () {
    var REGISTER = 'ImportSet';
    var AGENT = 'Other Automated';
    var COMPANY = 'Tamberline Retail Group';
    var CLASS = 'cmdb_ci_computer';
    var RULE_TABLE = 'cmdb_reconciliation_definition';
    var HISTORY_TABLE = 'cmdb_datasource_last_update';
    var TIME_BUDGET_SECONDS = 150;

    function log(msg) { gs.info('[TMB] ' + msg); }
    function pad(value, width) { value = value + ''; while (value.length < width) value += ' '; return value; }
    function text(v) { if (v == null) return ''; return v + ''; }
    function has(map, key) { return Object.prototype.hasOwnProperty.call(map, key); }

    // ---------------------------------------------------------------- checks
    var haveEngine = false;
    if (typeof sn_cmdb != 'undefined') { if (typeof sn_cmdb.IdentificationEngine != 'undefined') haveEngine = true; }
    if (!haveEngine) { gs.error('[TMB] The identification engine is not available on this instance.'); return; }

    var company = new GlideRecord('core_company');
    if (!company.get('name', COMPANY)) { gs.error('[TMB] Company not found - Projects 1 and 2 must be in place first.'); return; }
    var companyId = company.getUniqueValue();

    // The agent must be "second" for location, otherwise the plan has changed and this script is not the right fix.
    var rule = new GlideRecord(RULE_TABLE);
    rule.addQuery('applies_to', CLASS);
    rule.addQuery('active', true);
    rule.query();
    var registerFirst = false, ruleCount = rule.getRowCount();
    while (rule.next()) {
        if (text(rule.getValue('discovery_source')) == REGISTER) {
            if (text(rule.getValue('priority')) == '100') { if ((',' + text(rule.getValue('attributes')) + ',').indexOf(',location,') > -1) registerFirst = true; }
        }
    }
    if (ruleCount != 4) { gs.error('[TMB] STOPPED. Nothing was changed. Expected 4 active rules for computers but found ' + ruleCount + '. Run script 04 first.'); return; }
    if (!registerFirst) { gs.error('[TMB] STOPPED. Nothing was changed. No rule puts the register first for location. Send me this line.'); return; }

    var zz = new GlideRecord('cmdb_ci_hardware');
    zz.addQuery('name', 'STARTSWITH', 'zz-recon-');
    zz.query();
    if (zz.hasNext()) { gs.error('[TMB] STOPPED. Nothing was changed. Made-up test devices are still in the CMDB. Run script 05 first.'); return; }

    // ---------------------------------------------------------------- read the devices
    var devices = [], agentTouched = 0;
    var ci = new GlideRecord(CLASS);
    ci.addQuery('company', companyId);
    ci.orderBy('name');
    ci.query();
    while (ci.next()) {
        var d = { id: ci.getUniqueValue(), cls: text(ci.getValue('sys_class_name')), name: text(ci.getValue('name')), serial: text(ci.getValue('serial_number')),
            location: text(ci.getValue('location')), type: text(ci.getValue('short_description')) };
        if (text(ci.getValue('discovery_source')) == AGENT) agentTouched++;
        devices.push(d);
    }
    if (agentTouched > 0) {
        gs.error('[TMB] STOPPED. Nothing was changed. ' + agentTouched + ' computer(s) have already been written by the agent. This script belongs before the agent is loaded. Send me this line.');
        return;
    }

    // Devices that already have the note are done.
    function noted() {
        var map = {};
        var h = new GlideRecord(HISTORY_TABLE);
        h.addQuery('attribute', 'location');
        h.addQuery('discovery_source', REGISTER);
        h.query();
        while (h.next()) map[text(h.getValue('record'))] = true;
        return map;
    }
    var done = noted(), waiting = [], i;
    for (i = 0; i < devices.length; i++) { if (!has(done, devices[i].id)) waiting.push(devices[i]); }

    log('================ TAMBERLINE: THE REGISTER SPEAKS AGAIN ================');
    log(pad('Tamberline computers and servers', 52) + devices.length + '   (expect 768)');
    log(pad('Already noted as the register\'s', 52) + (devices.length - waiting.length));
    log(pad('Still to send', 52) + waiting.length);

    function payload(d) {
        var values = { name: d.name };
        if (d.serial != '') values.serial_number = d.serial;
        if (d.location != '') values.location = d.location;
        if (d.type != '') values.short_description = d.type;
        return JSON.stringify({ items: [{ className: d.cls, values: values }] });
    }
    function answer(raw) {
        var item = JSON.parse(raw).items[0];
        return { operation: text(item.operation), sysId: text(item.sysId) };
    }

    // ---------------------------------------------------------------- dry run: would the engine find the right device?
    // identifyCI asks the engine "which device is this?" without writing anything.
    var canAsk = false, wrong = [];
    try {
        if (waiting.length > 0) { if (answer(sn_cmdb.IdentificationEngine.identifyCI(payload(waiting[0]))).operation != '') canAsk = true; }
    } catch (e) { canAsk = false; }
    if (canAsk) {
        for (i = 0; i < waiting.length; i++) {
            var guess = answer(sn_cmdb.IdentificationEngine.identifyCI(payload(waiting[i])));
            var fine = true;
            if (guess.operation == 'INSERT') fine = false;
            if (guess.sysId != waiting[i].id) fine = false;
            if (!fine) wrong.push(waiting[i].name + ' (engine said ' + guess.operation + ')');
        }
        if (wrong.length > 0) {
            gs.error('[TMB] STOPPED. Nothing was changed. For ' + wrong.length + ' device(s) the engine would not find the same device again: ' +
                wrong.slice(0, 10).join('; ') + '. Send me this line.');
            return;
        }
        log(pad('Dry run: engine finds the same device again', 52) + waiting.length + ' of ' + waiting.length);
    } else if (waiting.length > 0) {
        log('Dry run not available on this instance. Each device is checked as it is sent instead.');
    }

    // ---------------------------------------------------------------- send
    var started = new Date().getTime(), sent = 0, unchanged = 0, updated = 0, stoppedForTime = false, problem = '';
    for (i = 0; i < waiting.length; i++) {
        if ((new Date().getTime() - started) / 1000 > TIME_BUDGET_SECONDS) { stoppedForTime = true; break; }
        var reply = answer(sn_cmdb.IdentificationEngine.createOrUpdateCI(REGISTER, payload(waiting[i])));
        sent++;
        if (reply.operation == 'INSERT') { problem = waiting[i].name + ': the engine created a NEW device instead of finding the existing one'; break; }
        if (reply.sysId != waiting[i].id) { problem = waiting[i].name + ': the engine matched a different device'; break; }
        if (reply.operation == 'NO_CHANGE') unchanged++; else updated++;
    }

    // ---------------------------------------------------------------- report
    var after = noted(), have = 0;
    for (i = 0; i < devices.length; i++) { if (has(after, devices[i].id)) have++; }
    log('---- This run ----');
    log(pad('Devices sent as the register', 52) + sent);
    log(pad('Engine answered "no change"', 52) + unchanged + '   (expect all of them: nothing should change)');
    log(pad('Engine answered "updated"', 52) + updated + '   (expect 0)');
    log('---- The notes the engine now holds ----');
    log(pad('Computers whose location is noted as the register\'s', 52) + have + ' of ' + devices.length);
    if (problem != '') { gs.error('[TMB] STOPPED after ' + sent + ' device(s). ' + problem + '. Send me this output.'); return; }
    if (stoppedForTime) { log('RESULT: NOT FINISHED. It stopped for time. Run this script again; it continues where it left off.'); return; }
    if (have == devices.length) log('RESULT: FINISHED. Every location now carries the register\'s name. The agent can be loaded safely. Next: script 07.');
    else log('RESULT: ' + (devices.length - have) + ' device(s) still have no note. Send me this output.');
})();
