/*
 * Tamberline Retail Group - Project 3 - Script 2: COMPARE THE TWO SOURCES (read-only)
 *
 * The CMDB holds what the asset register said (Project 2). The staging table holds what the
 * endpoint agent says. This script lines the two up, device by device, and counts:
 *   - how many devices both sources know, and how many only one of them knows
 *   - where the two sources DISAGREE (same device, different value)
 *   - where the agent can FILL A GAP (the CMDB has nothing, the agent has a value)
 * It changes nothing. Its numbers are the "before" picture for this project.
 *
 * Where to run: All > System Definition > Scripts - Background  (scope: global)
 */
(function () {
    var STAGING = 'u_tmb_endpoint_scan';
    var COMPANY = 'Tamberline Retail Group';
    var COLUMNS = ['agent_id', 'device_name', 'serial', 'vendor', 'model', 'chassis', 'os_name', 'os_build', 'ip', 'mac',
        'cpu_cores', 'ram_mb', 'disk_gb', 'site_code', 'agent_version', 'last_checkin'];

    function log(msg) { gs.info('[TMB] ' + msg); }
    function pad(value, width) { value = value + ''; while (value.length < width) value += ' '; return value; }

    // ---- helpers:start (plain JavaScript, no ServiceNow calls) ----
    function text(v) { if (v == null) return ''; return v + ''; }
    function trim(v) { return text(v).replace(/^\s+/, '').replace(/\s+$/, ''); }
    function lower(v) { return trim(v).toLowerCase(); }
    function has(map, key) { return Object.prototype.hasOwnProperty.call(map, key); }

    // The same tidying rules as Project 2, so both sources are compared like for like.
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
    // The agent names sites by code. Each code is one of the 15 real locations.
    var SITES = {
        'HQ': 'Tamberline HQ - Manchester', 'LDS-DC1': 'Tamberline Data Centre - Leeds', 'BHM-DIST': 'Tamberline Distribution Centre - Birmingham',
        'STR-MAN': 'Tamberline Store - Manchester', 'STR-LEE': 'Tamberline Store - Leeds', 'STR-BIR': 'Tamberline Store - Birmingham',
        'STR-LIV': 'Tamberline Store - Liverpool', 'STR-SHE': 'Tamberline Store - Sheffield', 'STR-BRI': 'Tamberline Store - Bristol',
        'STR-NEW': 'Tamberline Store - Newcastle', 'STR-NOT': 'Tamberline Store - Nottingham', 'STR-GLA': 'Tamberline Store - Glasgow',
        'STR-EDI': 'Tamberline Store - Edinburgh', 'STR-CAR': 'Tamberline Store - Cardiff', 'STR-LON': 'Tamberline Store - London'
    };
    function siteName(code) { var k = trim(code).toUpperCase(); if (has(SITES, k)) return SITES[k]; return ''; }
    // "2026-12-18 08:08:50" minus a number of days -> "2026-11-18"
    function daysBefore(stamp, days) {
        var d = new Date(parseInt(stamp.substring(0, 4), 10), parseInt(stamp.substring(5, 7), 10) - 1, parseInt(stamp.substring(8, 10), 10));
        d.setDate(d.getDate() - days);
        var m = (d.getMonth() + 1) + '', day = d.getDate() + '';
        if (m.length < 2) m = '0' + m;
        if (day.length < 2) day = '0' + day;
        return d.getFullYear() + '-' + m + '-' + day;
    }
    // ---- helpers:end ----

    // ---------------------------------------------------------------- setup
    var company = new GlideRecord('core_company');
    if (!company.get('name', COMPANY)) { gs.error('[TMB] Company not found - Projects 1 and 2 must be in place first.'); return; }
    var companyId = company.getUniqueValue();

    var probe = new GlideRecord(STAGING);
    if (!probe.isValid()) { gs.error('[TMB] Staging table ' + STAGING + ' does not exist. Do guide Step 3 first.'); return; }
    var sets = new GlideRecord('sys_import_set');
    sets.addQuery('table_name', STAGING);
    sets.orderByDesc('sys_created_on');
    sets.query();
    var loads = sets.getRowCount();
    if (!sets.next()) { gs.error('[TMB] Nothing has been loaded into ' + STAGING + ' yet.'); return; }
    var setId = sets.getUniqueValue();

    // ---------------------------------------------------------------- the 15 locations
    var locationIds = {};
    var loc = new GlideRecord('cmn_location');
    loc.addQuery('name', 'STARTSWITH', 'Tamberline');
    loc.query();
    while (loc.next()) locationIds[loc.getValue('name')] = loc.getUniqueValue();

    // ---------------------------------------------------------------- what the CMDB holds (computers and servers)
    var cis = [], bySerial = {}, byName = {}, c, i;
    var ci = new GlideRecord('cmdb_ci_computer');
    ci.addQuery('company', companyId);
    ci.query();
    while (ci.next()) {
        var item = {
            name: lower(ci.getValue('name')), serial: cleanSerial(ci.getValue('serial_number')), cls: text(ci.getValue('sys_class_name')),
            type: text(ci.getValue('short_description')), os: trim(ci.getValue('os_version')), ip: trim(ci.getValue('ip_address')),
            mac: cleanMac(ci.getValue('mac_address')), model: trim(ci.getValue('model_number')), location: text(ci.getValue('location')),
            status: text(ci.getValue('install_status')), ram: text(ci.getValue('ram')), reported: false
        };
        if (item.status == '') item.status = '1';
        cis.push(item);
        if (item.serial != '') bySerial['_' + item.serial.toUpperCase()] = cis.length - 1;
        if (item.name != '') byName['_' + item.name] = cis.length - 1;
    }
    var hardware = new GlideAggregate('cmdb_ci_hardware');
    hardware.addQuery('company', companyId);
    hardware.addAggregate('COUNT');
    hardware.query();
    var hardwareTotal = 0;
    if (hardware.next()) hardwareTotal = parseInt(hardware.getAggregate('COUNT'), 10);

    // ---------------------------------------------------------------- what the agent says
    var rows = [], newest = '';
    var gr = new GlideRecord(STAGING);
    gr.addQuery('sys_import_set', setId);
    gr.orderBy('sys_import_row');
    gr.query();
    while (gr.next()) {
        var row = {};
        for (c = 0; c < COLUMNS.length; c++) row[COLUMNS[c]] = trim(gr.getValue('u_' + COLUMNS[c]));
        row.name = cleanHost(row.device_name);
        row.serialClean = cleanSerial(row.serial);
        rows.push(row);
        if (row.last_checkin > newest) newest = row.last_checkin;
    }
    if (rows.length == 0) { gs.error('[TMB] The newest load into ' + STAGING + ' has no rows.'); return; }

    // One machine can be registered with the agent more than once. Keep its most recent report.
    var devices = [], deviceByKey = {};
    for (i = 0; i < rows.length; i++) {
        var key = rows[i].serialClean != '' ? 's_' + rows[i].serialClean.toUpperCase() : 'n_' + rows[i].name;
        if (!has(deviceByKey, key)) { deviceByKey[key] = devices.length; devices.push(rows[i]); }
        else if (rows[i].last_checkin > devices[deviceByKey[key]].last_checkin) devices[deviceByKey[key]] = rows[i];
    }

    // ---------------------------------------------------------------- line them up
    var n = {
        bySerial: 0, byName: 0, isNew: 0, clash: 0,
        renamed: 0, osDiffers: 0, ipDiffers: 0, macDiffers: 0, modelCase: 0, modelDiffers: 0, siteDiffers: 0,
        serialFill: 0, osFill: 0, ipFill: 0, macFill: 0, siteFill: 0, facts: 0,
        retired: 0, inStock: 0, stale: 0, windows10: 0, siteUnknown: 0
    };
    var renamedList = [], newList = [], retiredList = [], stockList = [], defaultNames = 0;
    var staleBefore = daysBefore(newest, 30);

    for (i = 0; i < devices.length; i++) {
        var d = devices[i], at = -1;
        if (d.serialClean != '') { if (has(bySerial, '_' + d.serialClean.toUpperCase())) { at = bySerial['_' + d.serialClean.toUpperCase()]; n.bySerial++; } }
        if (at == -1) { if (has(byName, '_' + d.name)) { at = byName['_' + d.name]; n.byName++; } }
        else if (has(byName, '_' + d.name)) { if (byName['_' + d.name] != at) n.clash++; }

        if (at == -1) {
            n.isNew++;
            newList.push(d.name);
            if (/^(laptop|desktop)-/.test(d.name)) defaultNames++;
        } else {
            var have = cis[at];
            have.reported = true;
            if (have.name != d.name) { n.renamed++; renamedList.push(have.name + ' is now ' + d.name); }
            if (have.serial == '') { if (d.serialClean != '') n.serialFill++; }
            if (d.os_build != '') {
                if (have.os == '') n.osFill++;
                else if (have.os != d.os_build) n.osDiffers++;
            }
            if (d.ip != '') {
                if (have.ip == '') n.ipFill++;
                else if (have.ip != d.ip) n.ipDiffers++;
            }
            var mac = cleanMac(d.mac);
            if (mac != '') {
                if (have.mac == '') n.macFill++;
                else if (have.mac != mac) n.macDiffers++;
            }
            if (d.model != '') {
                if (have.model != d.model) {
                    if (have.model.toLowerCase() == d.model.toLowerCase()) n.modelCase++;
                    else n.modelDiffers++;
                }
            }
            var site = siteName(d.site_code);
            if (site == '') n.siteUnknown++;
            else if (has(locationIds, site)) {
                if (have.location == '') n.siteFill++;
                else if (have.location != locationIds[site]) n.siteDiffers++;
            }
            if (have.ram == '') n.facts++;
            if (have.status == '7') { n.retired++; retiredList.push(have.name); }
            if (have.status == '6') { n.inStock++; stockList.push(have.name); }
            if (d.last_checkin.substring(0, 10) < staleBefore) n.stale++;
            if (d.os_build.indexOf('Windows 10 Pro') == 0) n.windows10++;
        }
    }

    // Devices the register knows that the agent did not report.
    var AGENT_TYPES = { 'Laptop': 1, 'Desktop': 1, 'POS terminal': 1 };
    var silent = 0, silentRetired = 0, silentStock = 0, cannotRun = 0;
    for (i = 0; i < cis.length; i++) {
        if (!cis[i].reported) {
            var canRun = has(AGENT_TYPES, cis[i].type);
            if (cis[i].cls == 'cmdb_ci_linux_server') canRun = true;
            if (cis[i].cls == 'cmdb_ci_win_server') canRun = true;
            if (!canRun) cannotRun++;
            else if (cis[i].status == '7') silentRetired++;
            else if (cis[i].status == '6') silentStock++;
            else silent++;
        }
    }
    var matched = n.bySerial + n.byName;
    var disagree = n.renamed + n.osDiffers + n.ipDiffers + n.macDiffers + n.modelCase + n.modelDiffers + n.siteDiffers;
    var gaps = n.serialFill + n.osFill + n.ipFill + n.macFill + n.siteFill;

    // ---------------------------------------------------------------- report
    var W = 58;
    log('================ TAMBERLINE: TWO SOURCES, BEFORE RECONCILING ================');
    log('Import set used: ' + sets.getDisplayValue('number') + ' (the newest of ' + loads + ' load(s) into ' + STAGING + ')');
    log(pad('Rows in the agent file', W) + rows.length);
    log(pad('Different devices in the agent file', W) + devices.length);
    log(pad('Rows that repeat a device (registered twice)', W) + (rows.length - devices.length));
    log(pad('Devices in the CMDB (all hardware)', W) + hardwareTotal);
    log(pad('  of which computers and servers', W) + cis.length);
    log('---- 1. Do the two sources know the same devices? ----');
    log(pad('In both: matched on serial number', W) + n.bySerial);
    log(pad('In both: matched on name (CMDB had no serial number)', W) + n.byName);
    log(pad('Only the agent knows it (not in the CMDB)', W) + n.isNew);
    log(pad('     of those, with a name Windows made up', W) + defaultNames);
    log(pad('Only the register knows it: agent should be on it', W) + silent);
    log(pad('Only the register knows it: retired or in stock', W) + (silentRetired + silentStock));
    log(pad('Only the register knows it: agent cannot run on it', W) + (cannotRun + hardwareTotal - cis.length));
    log(pad('Serial says one device, name says another', W) + n.clash);
    log('---- 2. Same device, different value: who is right? ----');
    log(pad('Name (the device was renamed)', W) + n.renamed);
    log(pad('Operating system version', W) + n.osDiffers);
    log(pad('IP address', W) + n.ipDiffers);
    log(pad('MAC address', W) + n.macDiffers);
    log(pad('Model, capital letters only', W) + n.modelCase);
    log(pad('Model, really different', W) + n.modelDiffers);
    log(pad('Location (agent site is not the register location)', W) + n.siteDiffers);
    log('---- 3. The CMDB has nothing, the agent has a value ----');
    log(pad('Serial number', W) + n.serialFill);
    log(pad('IP address', W) + n.ipFill);
    log(pad('MAC address', W) + n.macFill);
    log(pad('Operating system version', W) + n.osFill);
    log(pad('Location', W) + n.siteFill);
    log(pad('Memory, processor and disk (never recorded before)', W) + n.facts);
    log('---- 4. Things the comparison reveals ----');
    log(pad('Register says retired, agent still hears from it', W) + n.retired);
    log(pad('Register says in stock, agent still hears from it', W) + n.inStock);
    log(pad('Agent has not heard from it for over 30 days', W) + n.stale);
    log(pad('Still on Windows 10', W) + n.windows10);
    log(pad('Site code not recognised', W) + n.siteUnknown);
    for (i = 0; i < renamedList.length; i++) log('     renamed: ' + renamedList[i]);
    if (retiredList.length > 0) log('     retired but reporting: ' + retiredList.join(', '));
    if (stockList.length > 0) log('     in stock but reporting: ' + stockList.join(', '));
    if (newList.length > 0) log('     not in the CMDB: ' + newList.join(', '));
    log('RESULT: ' + rows.length + ' rows describe ' + devices.length + ' devices. ' + matched + ' are already in the CMDB and ' + n.isNew +
        ' are new. The two sources disagree on ' + disagree + ' values, and the agent can fill ' + gaps + ' gaps.');
})();
