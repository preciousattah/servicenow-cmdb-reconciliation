/*
 * Tamberline Retail Group - Project 3 - Script 8: CHECK THE RESULT (read-only)
 *
 * Lines the agent's file up with the CMDB again, exactly as script 02 did before the load,
 * and checks two things:
 *   - the agent's facts ARRIVED   (the differences from script 02 are gone)
 *   - the register's facts SURVIVED (location and status are as the register left them)
 * It changes nothing. Every line says OK or CHECK.
 *
 * Where to run: All > System Definition > Scripts - Background  (scope: global)
 */
(function () {
    var STAGING = 'u_tmb_endpoint_scan';
    var COMPANY = 'Tamberline Retail Group';
    var REGISTER = 'ImportSet';
    var AGENT = 'Other Automated';
    var HISTORY_TABLE = 'cmdb_datasource_last_update';
    var COLUMNS = ['agent_id', 'device_name', 'serial', 'vendor', 'model', 'chassis', 'os_name', 'os_build', 'ip', 'mac',
        'cpu_cores', 'ram_mb', 'disk_gb', 'site_code', 'agent_version', 'last_checkin'];
    var EXPECT = {
        hardware: 950, computers: 788, scanDevices: 631, awayFromHome: 41, newDevices: 20,
        retiredReporting: 5, stockReporting: 4, noSerial: 6, rows: 640, created: 20, matched: 620
    };

    function log(msg) { gs.info('[TMB] ' + msg); }
    function pad(value, width) { value = value + ''; while (value.length < width) value += ' '; return value; }
    var problems = 0;
    function check(label, actual, expected) {
        var ok = (actual + '') == (expected + '');
        if (!ok) problems++;
        log((ok ? 'OK    ' : 'CHECK ') + pad(label, 62) + pad(actual, 8) + '(expect ' + expected + ')');
    }
    function info(label, actual) { log('Info  ' + pad(label, 62) + actual); }

    // ---- helpers:start ----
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
    var SITES = {
        'HQ': 'Tamberline HQ - Manchester', 'LDS-DC1': 'Tamberline Data Centre - Leeds', 'BHM-DIST': 'Tamberline Distribution Centre - Birmingham',
        'STR-MAN': 'Tamberline Store - Manchester', 'STR-LEE': 'Tamberline Store - Leeds', 'STR-BIR': 'Tamberline Store - Birmingham',
        'STR-LIV': 'Tamberline Store - Liverpool', 'STR-SHE': 'Tamberline Store - Sheffield', 'STR-BRI': 'Tamberline Store - Bristol',
        'STR-NEW': 'Tamberline Store - Newcastle', 'STR-NOT': 'Tamberline Store - Nottingham', 'STR-GLA': 'Tamberline Store - Glasgow',
        'STR-EDI': 'Tamberline Store - Edinburgh', 'STR-CAR': 'Tamberline Store - Cardiff', 'STR-LON': 'Tamberline Store - London'
    };
    function siteName(code) { var k = trim(code).toUpperCase(); if (has(SITES, k)) return SITES[k]; return ''; }
    // ---- helpers:end ----

    var company = new GlideRecord('core_company');
    if (!company.get('name', COMPANY)) { gs.error('[TMB] Company not found.'); return; }
    var companyId = company.getUniqueValue();
    var probe = new GlideRecord(STAGING);
    if (!probe.isValid()) { gs.error('[TMB] Staging table ' + STAGING + ' does not exist.'); return; }
    var sets = new GlideRecord('sys_import_set');
    sets.addQuery('table_name', STAGING);
    sets.orderByDesc('sys_created_on');
    sets.query();
    if (!sets.next()) { gs.error('[TMB] Nothing has been loaded into ' + STAGING + ' yet.'); return; }
    var setId = sets.getUniqueValue();

    function countWhere(table, encodedQuery) {
        var ga = new GlideAggregate(table);
        ga.addEncodedQuery(encodedQuery);
        ga.addAggregate('COUNT');
        ga.query();
        if (ga.next()) return parseInt(ga.getAggregate('COUNT'), 10);
        return 0;
    }
    // How many values of a field are used by more than one Tamberline device.
    function repeated(field) {
        var ga = new GlideAggregate('cmdb_ci_hardware');
        ga.addQuery('company', companyId);
        ga.addAggregate('COUNT', field);
        ga.groupBy(field);
        ga.query();
        var n = 0;
        while (ga.next()) {
            if (text(ga.getValue(field)) != '') { if (parseInt(ga.getAggregate('COUNT', field), 10) > 1) n++; }
        }
        return n;
    }

    var locationIds = {};
    var loc = new GlideRecord('cmn_location');
    loc.addQuery('name', 'STARTSWITH', 'Tamberline');
    loc.query();
    while (loc.next()) locationIds[loc.getValue('name')] = loc.getUniqueValue();

    // ---------------------------------------------------------------- the CMDB now
    var cis = [], bySerial = {}, byName = {}, i, c;
    var ci = new GlideRecord('cmdb_ci_computer');
    ci.addQuery('company', companyId);
    ci.query();
    while (ci.next()) {
        var item = {
            id: ci.getUniqueValue(), name: lower(ci.getValue('name')), serial: cleanSerial(ci.getValue('serial_number')), type: text(ci.getValue('short_description')),
            os: trim(ci.getValue('os_version')), ip: trim(ci.getValue('ip_address')), mac: cleanMac(ci.getValue('mac_address')), model: trim(ci.getValue('model_number')),
            location: text(ci.getValue('location')), department: text(ci.getValue('department')), status: text(ci.getValue('install_status')),
            ram: text(ci.getValue('ram')), cores: text(ci.getValue('cpu_core_count')), disk: text(ci.getValue('disk_space')), source: text(ci.getValue('discovery_source'))
        };
        if (item.status == '') item.status = '1';
        cis.push(item);
        if (item.serial != '') bySerial['_' + item.serial.toUpperCase()] = cis.length - 1;
        if (item.name != '') byName['_' + item.name] = cis.length - 1;
    }

    // ---------------------------------------------------------------- the agent's newest report for each device
    var rows = [], states = {};
    var gr = new GlideRecord(STAGING);
    gr.addQuery('sys_import_set', setId);
    gr.orderBy('sys_import_row');
    gr.query();
    while (gr.next()) {
        var row = { state: text(gr.getValue('sys_import_state')) };
        for (c = 0; c < COLUMNS.length; c++) row[COLUMNS[c]] = trim(gr.getValue('u_' + COLUMNS[c]));
        row.name = cleanHost(row.device_name);
        row.serialClean = cleanSerial(row.serial);
        rows.push(row);
        states[row.state] = (has(states, row.state) ? states[row.state] : 0) + 1;
    }
    var devices = [], deviceByKey = {};
    for (i = 0; i < rows.length; i++) {
        var key = rows[i].serialClean != '' ? 's_' + rows[i].serialClean.toUpperCase() : 'n_' + rows[i].name;
        if (!has(deviceByKey, key)) { deviceByKey[key] = devices.length; devices.push(rows[i]); }
        else if (rows[i].last_checkin > devices[deviceByKey[key]].last_checkin) devices[deviceByKey[key]] = rows[i];
    }

    var n = { missing: 0, name: 0, serial: 0, os: 0, ip: 0, mac: 0, model: 0, facts: 0, away: 0, retired: 0, stock: 0, bySerialNow: 0 };
    var reportedIds = {};
    for (i = 0; i < devices.length; i++) {
        var d = devices[i], at = -1;
        if (d.serialClean != '') { if (has(bySerial, '_' + d.serialClean.toUpperCase())) { at = bySerial['_' + d.serialClean.toUpperCase()]; n.bySerialNow++; } }
        if (at == -1) { if (has(byName, '_' + d.name)) at = byName['_' + d.name]; }
        if (at == -1) n.missing++;
        else {
            var have = cis[at];
            reportedIds[have.id] = true;
            if (have.name != d.name) n.name++;
            if (have.serial != d.serialClean) n.serial++;
            if (have.os != d.os_build) n.os++;
            if (have.ip != d.ip) n.ip++;
            if (have.mac != cleanMac(d.mac)) n.mac++;
            if (have.model != d.model) n.model++;
            var factsOk = true;
            if (have.ram != d.ram_mb) factsOk = false;
            if (have.cores != d.cpu_cores) factsOk = false;
            if (parseFloat(have.disk) != parseFloat(d.disk_gb)) factsOk = false;
            if (!factsOk) n.facts++;
            var site = siteName(d.site_code);
            if (has(locationIds, site)) { if (have.location != locationIds[site]) n.away++; }
            if (have.status == '7') n.retired++;
            if (have.status == '6') n.stock++;
        }
    }

    // ---------------------------------------------------------------- report
    log('================ TAMBERLINE: TWO SOURCES, AFTER RECONCILING ================');
    log('---- 1. Is the count right? ----');
    check('Tamberline devices in the CMDB (930 + 20 new)', countWhere('cmdb_ci_hardware', 'company=' + companyId), EXPECT.hardware);
    check('  of which computers and servers (768 + 20 new)', cis.length, EXPECT.computers);
    check('Names used by more than one device', repeated('name'), 0);
    check('Serial numbers used by more than one device', repeated('serial_number'), 0);
    check('Made-up test devices left behind', countWhere('cmdb_ci_hardware', 'nameSTARTSWITHzz-recon-'), 0);

    log('---- 2. The agent\'s facts arrived (script 02 counted these as differences) ----');
    check('Devices in the agent file', devices.length, EXPECT.scanDevices);
    check('  found in the CMDB by serial number', n.bySerialNow, EXPECT.scanDevices);
    check('  not in the CMDB                                (was 20)', n.missing, 0);
    check('  name differs from the agent                    (was 6)', n.name, 0);
    check('  serial number differs or is missing            (was 38)', n.serial, 0);
    check('  OS version differs from the agent              (was 261)', n.os, 0);
    check('  IP address differs or is missing               (was 253)', n.ip, 0);
    check('  MAC address differs or is missing              (was 37)', n.mac, 0);
    check('  model differs from the agent                   (was 18)', n.model, 0);
    check('  memory, processor or disk missing              (was 611)', n.facts, 0);
    var noSerial = 0;
    for (i = 0; i < cis.length; i++) { if (cis[i].serial == '') noSerial++; }
    check('Computers still without a serial number        (was 44)', noSerial, EXPECT.noSerial);

    log('---- 3. The register\'s facts survived ----');
    check('Devices the agent saw away from home, location kept', n.away, EXPECT.awayFromHome);
    check('Register says retired, agent still hears from it', n.retired, EXPECT.retiredReporting);
    check('Register says in stock, agent still hears from it', n.stock, EXPECT.stockReporting);
    var newNoPlace = 0, newNoType = 0, newNoDepartment = 0, newCount = 0, oldNoDepartment = 0;
    var notes = { register: 0, agent: 0 };
    var hist = new GlideRecord(HISTORY_TABLE);
    hist.addQuery('attribute', 'location');
    hist.query();
    var placeBy = {};
    while (hist.next()) placeBy[text(hist.getValue('record'))] = text(hist.getValue('discovery_source'));
    for (i = 0; i < cis.length; i++) {
        var by = has(placeBy, cis[i].id) ? placeBy[cis[i].id] : '';
        if (by == REGISTER) notes.register++;
        if (by == AGENT) {
            notes.agent++;
            newCount++;
            if (cis[i].location == '') newNoPlace++;
            if (cis[i].type == '') newNoType++;
            if (cis[i].department == '') newNoDepartment++;
        } else if (cis[i].department == '') oldNoDepartment++;
    }
    check('Locations the engine notes as the register\'s', notes.register, EXPECT.computers - EXPECT.newDevices);
    check('Locations the engine notes as the agent\'s (new devices)', notes.agent, EXPECT.newDevices);
    check('Register devices that lost their department', oldNoDepartment, 0);

    log('---- 4. The 20 devices only the agent knows ----');
    check('New devices', newCount, EXPECT.newDevices);
    check('  with a location, taken from the agent', newCount - newNoPlace, EXPECT.newDevices);
    check('  with a type of device', newCount - newNoType, EXPECT.newDevices);
    info('  with no department (the agent cannot know it)', newNoDepartment);

    log('---- 5. What happened to each row of the agent file? ----');
    function state(name) { return has(states, name) ? states[name] : 0; }
    check('Rows in the file', rows.length, EXPECT.rows);
    check('Rows that created a new device', state('inserted'), EXPECT.created);
    check('Rows matched to a device already there', state('updated') + state('ignored'), EXPECT.matched);
    check('Rows with an error', state('error'), 0);
    check('Rows not handled yet', rows.length - state('inserted') - state('updated') - state('ignored') - state('error'), 0);

    log('---- 6. For information ----');
    var both = 0, onlyRegister = 0;
    for (i = 0; i < cis.length; i++) { if (has(reportedIds, cis[i].id)) both++; else onlyRegister++; }
    info('Computers described by the agent', both);
    info('Computers only the register describes', onlyRegister);
    info('Other hardware (printers, switches...), register only', countWhere('cmdb_ci_hardware', 'company=' + companyId) - cis.length);
    var srcCount = {};
    for (i = 0; i < cis.length; i++) srcCount[cis[i].source] = (has(srcCount, cis[i].source) ? srcCount[cis[i].source] : 0) + 1;
    for (var s in srcCount) { if (has(srcCount, s)) info('"Discovery source" on the computer = ' + (s == '' ? '(empty)' : s), srcCount[s]); }

    if (problems == 0) log('RESULT: the agent\'s facts are in, the register\'s facts are intact, and ' + EXPECT.newDevices + ' new devices were added. Reconciliation worked.');
    else log('RESULT: ' + problems + ' line(s) need a look. Send me this output.');
})();
