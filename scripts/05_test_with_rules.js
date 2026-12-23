/*
 * Tamberline Retail Group - Project 3 - Script 5: TEST WITH RULES
 *
 * Repeats the two-source test now that the reconciliation rules exist, on made-up devices only.
 * For each test it says what I predicted and what really happened.
 *
 *   OK         = it happened as predicted
 *   DIFFERENT  = it did not; send me the output
 *   LEARNED    = I did not know the answer in advance; the result decides how the real load is done
 *
 * It uses the three devices script 03 left behind (written BEFORE the rules existed, like your 930
 * real devices) and creates three more. At the end it removes every made-up device.
 * The rules stay. No real device is touched.
 *
 * Run this AFTER script 04.
 * Where to run: All > System Definition > Scripts - Background  (scope: global)
 */
(function () {
    var REGISTER = 'ImportSet';
    var AGENT = 'Other Automated';
    var CLASS = 'cmdb_ci_computer';
    var RULE_TABLE = 'cmdb_reconciliation_definition';
    var HISTORY_TABLE = 'cmdb_datasource_last_update';
    var OLD_OS = 'Windows 10 Pro 22H2', NEW_OS = 'Windows 11 Pro 24H2';

    function log(msg) { gs.info('[TMB] ' + msg); }
    function pad(value, width) { value = value + ''; while (value.length < width) value += ' '; return value; }
    function text(v) { if (v == null) return ''; return v + ''; }
    function cut(v, max) { v = v + ''; if (v.length > max) return v.substring(0, max) + '...'; return v; }

    // ---------------------------------------------------------------- safety checks
    var haveEngine = false;
    if (typeof sn_cmdb != 'undefined') { if (typeof sn_cmdb.IdentificationEngine != 'undefined') haveEngine = true; }
    if (!haveEngine) { gs.error('[TMB] The identification engine is not available on this instance.'); return; }

    var rules = new GlideRecord(RULE_TABLE);
    rules.addQuery('applies_to', CLASS);
    rules.addQuery('active', true);
    rules.query();
    var forAgent = 0, forRegister = 0;
    while (rules.next()) {
        if (text(rules.getValue('discovery_source')) == AGENT) forAgent++;
        if (text(rules.getValue('discovery_source')) == REGISTER) forRegister++;
    }
    var rulesReady = true;
    if (rules.getRowCount() != 4) rulesReady = false;
    if (forAgent != 2) rulesReady = false;
    if (forRegister != 2) rulesReady = false;
    if (!rulesReady) {
        gs.error('[TMB] STOPPED. Nothing was changed. Expected 4 active rules for computers (2 for each source) but found ' + rules.getRowCount() +
            ' (' + forAgent + ' for the agent, ' + forRegister + ' for the register). Run script 04 first.');
        return;
    }
    function idByName(name) {
        var ci = new GlideRecord(CLASS);
        ci.addQuery('name', name);
        ci.query();
        if (ci.getRowCount() != 1) return '';
        ci.next();
        return ci.getUniqueValue();
    }
    var P = idByName('zz-recon-11'), Q = idByName('zz-recon-12'), N = idByName('zz-recon-13');
    var haveOld = true;
    if (P == '') haveOld = false;
    if (Q == '') haveOld = false;
    if (N == '') haveOld = false;
    if (!haveOld) {
        gs.error('[TMB] STOPPED. Nothing was changed. The made-up devices zz-recon-11, 12 and 13 from script 03 are not all in the CMDB. ' +
            'Either script 03 was not run, or this script has already finished. Send me this line if you are unsure.');
        return;
    }
    function locationId(name) {
        var l = new GlideRecord('cmn_location');
        if (l.get('name', name)) return l.getUniqueValue();
        return '';
    }
    var MANCHESTER = locationId('Tamberline Store - Manchester'), BRISTOL = locationId('Tamberline Store - Bristol'), LEEDS = locationId('Tamberline Store - Leeds');
    var haveLocations = true;
    if (MANCHESTER == '') haveLocations = false;
    if (BRISTOL == '') haveLocations = false;
    if (LEEDS == '') haveLocations = false;
    if (!haveLocations) { gs.error('[TMB] The Tamberline store locations were not found - Project 1 must be in place.'); return; }

    // ---------------------------------------------------------------- talking to the engine
    var firstReply = '';
    function send(source, values) {
        var payload = { items: [{ className: CLASS, values: values }] };
        var raw = sn_cmdb.IdentificationEngine.createOrUpdateCI(source, JSON.stringify(payload));
        var item = JSON.parse(raw).items[0];
        if (source == AGENT) { if (firstReply == '') firstReply = raw; }
        return { operation: text(item.operation), sysId: text(item.sysId) };
    }
    function place(display) {
        if (display.indexOf('Manchester') > -1) return 'Manchester';
        if (display.indexOf('Bristol') > -1) return 'Bristol';
        if (display.indexOf('Leeds') > -1) return 'Leeds';
        if (display == '') return '(empty)';
        return display;
    }
    function look(sysId) {
        var ci = new GlideRecord(CLASS);
        if (!ci.get(sysId)) return { name: '(gone)', serial: '', os: '', ip: '', place: '', tag: '', ram: '' };
        return { name: text(ci.getValue('name')), serial: text(ci.getValue('serial_number')), os: text(ci.getValue('os_version')), ip: text(ci.getValue('ip_address')),
            place: place(text(ci.getDisplayValue('location'))), tag: text(ci.getValue('asset_tag')), ram: text(ci.getValue('ram')) };
    }
    var right = 0, wrong = 0, learned = 0;
    function check(label, actual, expected) {
        if (actual == '') actual = '(empty)';
        if (actual == expected) { right++; log('     OK         ' + pad(label, 50) + actual); }
        else { wrong++; log('     DIFFERENT  ' + pad(label, 50) + actual + '   <-- I predicted ' + expected); }
    }
    function learn(label, actual, ifThis, meansThis, otherwise) {
        if (actual == '') actual = '(empty)';
        learned++;
        log('     LEARNED    ' + pad(label, 50) + actual + '   (' + (actual == ifThis ? meansThis : otherwise) + ')');
    }
    function history(sysId) {
        var h = new GlideRecord(HISTORY_TABLE);
        if (!h.isValid()) return 'no history table';
        h.addQuery('record', sysId);
        h.orderBy('attribute');
        h.query();
        var parts = [];
        while (h.next()) parts.push(text(h.getValue('attribute')) + '=' + text(h.getValue('discovery_source')));
        if (parts.length == 0) return 'none';
        return parts.length + ' line(s): ' + cut(parts.join(', '), 420);
    }

    log('================ TAMBERLINE: TWO SOURCES, WITH RULES ================');
    log('History the engine holds for a device written BEFORE the rules (zz-recon-11): ' + history(P));

    // ---------------------------------------------------------------- preparation
    // R: written by the register AFTER the rules exist.   S: the same, and the agent will never report it.
    var R = send(REGISTER, { name: 'zz-recon-14', serial_number: 'ZZRECON0014', asset_tag: 'ZZTAG14', os: 'Windows', os_version: OLD_OS, ip_address: '10.101.0.214', location: MANCHESTER }).sysId;
    var S = send(REGISTER, { name: 'zz-recon-15', serial_number: 'ZZRECON0015', asset_tag: 'ZZTAG15', os: 'Windows', os_version: OLD_OS, ip_address: '10.101.0.215', location: MANCHESTER }).sysId;
    // Q: written before the rules, and now sent again by the register with the very same values.
    var again = send(REGISTER, { name: 'zz-recon-12', serial_number: 'ZZRECON0012', asset_tag: 'ZZTAG12', os: 'Windows', os_version: OLD_OS, ip_address: '10.101.0.212', location: MANCHESTER });
    log('Register sent zz-recon-12 again, unchanged. The engine answered: ' + again.operation);
    log('History for zz-recon-12 after that: ' + history(Q));
    log('History for zz-recon-14 (created after the rules): ' + history(R));

    function agentReport(name, serial, ip) {
        return { name: name, serial_number: serial, os: 'Windows', os_version: NEW_OS, ip_address: ip, location: BRISTOL, asset_tag: 'ZZAGENT' + serial.substring(9),
            ram: '16384', cpu_count: '1', cpu_core_count: '10', disk_space: '512' };
    }

    // ---------------------------------------------------------------- Test 1
    log('---- Test 1. The laptop story: the agent reports a newer OS and a different place ----');
    log('  Device created by the register AFTER the rules (zz-recon-14):');
    send(AGENT, agentReport('zz-recon-14', 'ZZRECON0014', '10.106.2.214'));
    var s = look(R);
    check('OS version becomes the agent\'s', s.os, NEW_OS);
    check('IP address becomes the agent\'s', s.ip, '10.106.2.214');
    check('Memory is filled in by the agent', s.ram, '16384');
    check('Location stays with the register', s.place, 'Manchester');
    check('Asset tag stays with the register', s.tag, 'ZZTAG14');

    log('  Device written BEFORE the rules, never sent again (zz-recon-11) - this is what your 930 real devices are like:');
    send(AGENT, agentReport('zz-recon-11', 'ZZRECON0011', '10.106.2.211'));
    s = look(P);
    check('OS version becomes the agent\'s', s.os, NEW_OS);
    check('Memory is filled in by the agent', s.ram, '16384');
    learn('Location', s.place, 'Manchester', 'protected even without history', 'NOT protected: the register must speak again before the agent is loaded');
    learn('Asset tag', s.tag, 'ZZTAG11', 'protected even without history', 'NOT protected: a source with no rule can still write');

    log('  Device written before the rules, then sent again unchanged by the register (zz-recon-12):');
    send(AGENT, agentReport('zz-recon-12', 'ZZRECON0012', '10.106.2.212'));
    s = look(Q);
    check('OS version becomes the agent\'s', s.os, NEW_OS);
    learn('Location', s.place, 'Manchester', 'protected: sending the register again is enough', 'NOT protected: sending unchanged values is not enough');
    learn('Asset tag', s.tag, 'ZZTAG12', 'protected', 'NOT protected');

    // ---------------------------------------------------------------- Test 2
    log('---- Test 2. The register is loaded again with its old values, and a new location (zz-recon-14) ----');
    send(REGISTER, { name: 'zz-recon-14', serial_number: 'ZZRECON0014', os: 'Windows', os_version: OLD_OS, ip_address: '10.101.0.214', location: LEEDS });
    s = look(R);
    check('OS version stays the agent\'s (old value refused)', s.os, NEW_OS);
    check('IP address stays the agent\'s (old value refused)', s.ip, '10.106.2.214');
    check('Location changes, because the register owns it', s.place, 'Leeds');

    // ---------------------------------------------------------------- Test 3
    log('---- Test 3. The agent fills gaps on a device that had no serial number (zz-recon-13) ----');
    var fill = send(AGENT, { name: 'zz-recon-13', serial_number: 'ZZRECON0013', os: 'Windows', os_version: NEW_OS, ip_address: '10.101.3.13', location: BRISTOL });
    s = look(N);
    check('Matched the existing device (not a new one)', fill.sysId == N ? 'matched' : 'created a new one', 'matched');
    check('Serial number is filled in', s.serial, 'ZZRECON0013');
    check('IP address is filled in', s.ip, '10.101.3.13');

    // ---------------------------------------------------------------- Test 4
    log('---- Test 4. A renamed device: same serial number, new name (zz-recon-12 becomes zz-recon-22) ----');
    send(AGENT, { name: 'zz-recon-22', serial_number: 'ZZRECON0012', os: 'Windows', os_version: NEW_OS });
    check('Name becomes the agent\'s', look(Q).name, 'zz-recon-22');
    send(REGISTER, { name: 'zz-recon-12', serial_number: 'ZZRECON0012', os: 'Windows', os_version: OLD_OS });
    check('Register cannot put the old name back', look(Q).name, 'zz-recon-22');

    // ---------------------------------------------------------------- Test 5
    log('---- Test 5. A device the agent never reports, like a handheld scanner (zz-recon-15) ----');
    send(REGISTER, { name: 'zz-recon-15', serial_number: 'ZZRECON0015', os: 'Windows', os_version: 'Windows 11 Pro 23H2', ip_address: '10.101.0.99' });
    s = look(S);
    check('Register may still update the OS version', s.os, 'Windows 11 Pro 23H2');
    check('Register may still update the IP address', s.ip, '10.101.0.99');

    // ---------------------------------------------------------------- Test 6
    log('---- Test 6. A device only the agent knows (zz-recon-16) ----');
    var fresh = send(AGENT, { name: 'zz-recon-16', serial_number: 'ZZRECON0016', os: 'Windows', os_version: NEW_OS, ip_address: '10.106.2.216', location: BRISTOL });
    var A = fresh.sysId;
    check('The agent creates it', fresh.operation, 'INSERT');
    check('It gets the agent\'s location, the only one known', look(A).place, 'Bristol');
    send(REGISTER, { name: 'zz-recon-16', serial_number: 'ZZRECON0016', location: MANCHESTER });
    check('The register later corrects the location', look(A).place, 'Manchester');
    send(AGENT, { name: 'zz-recon-16', serial_number: 'ZZRECON0016', os: 'Windows', os_version: NEW_OS, location: BRISTOL });
    check('After that the agent can no longer change it', look(A).place, 'Manchester');

    // ---------------------------------------------------------------- for me: how the engine reports its decisions
    log('---- Notes for writing the real load ----');
    log('     History for zz-recon-14 now: ' + history(R));
    log('     History for zz-recon-11 now: ' + history(P));
    log('     First reply the engine gave the agent: ' + cut(firstReply, 900));

    // ---------------------------------------------------------------- remove every made-up device
    var removed = 0;
    var gone = new GlideRecord(CLASS);
    gone.addQuery('name', 'STARTSWITH', 'zz-recon-');
    gone.query();
    var ids = [];
    while (gone.next()) ids.push(gone.getUniqueValue());
    for (var i = 0; i < ids.length; i++) {
        if (gs.tableExists('alm_asset')) {
            var asset = new GlideRecord('alm_asset');
            asset.addQuery('ci', ids[i]);
            asset.query();
            while (asset.next()) asset.deleteRecord();
        }
        if (gs.tableExists(HISTORY_TABLE)) {
            var h = new GlideRecord(HISTORY_TABLE);
            h.addQuery('record', ids[i]);
            h.query();
            while (h.next()) h.deleteRecord();
        }
        var ci = new GlideRecord(CLASS);
        if (ci.get(ids[i])) { ci.deleteRecord(); removed++; }
    }
    var still = new GlideRecord('cmdb_ci_hardware');
    still.addQuery('name', 'STARTSWITH', 'zz-recon-');
    still.query();
    log('---- Housekeeping ----');
    log('     Made-up devices removed: ' + removed + '   (expect 6)     still in the CMDB: ' + still.getRowCount() + '   (expect 0)');
    log('RESULT: ' + right + ' of ' + (right + wrong) + ' predictions held, and ' + learned + ' things were learned. ' +
        'Send me every [TMB] line: the LEARNED lines decide how the real load is done.');
})();
