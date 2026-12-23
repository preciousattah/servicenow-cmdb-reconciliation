/*
 * Tamberline Retail Group - Project 3 - Script 3: TEST WITHOUT RULES
 *
 * Shows the problem this project solves. It makes up ONE laptop and lets the two sources
 * take turns describing it. With no reconciliation rules, whoever writes last wins on every field.
 *
 * At the end it leaves THREE made-up devices in the CMDB (zz-recon-11, 12 and 13), written by the
 * register only. They are needed for the next test (script 05), which removes them. They have no
 * company, so they are never counted as Tamberline devices.
 *
 * Run this BEFORE script 04 (which creates the rules).
 * Where to run: All > System Definition > Scripts - Background  (scope: global)
 */
(function () {
    var REGISTER = 'ImportSet';          // the asset register (Project 2)
    var AGENT = 'Other Automated';       // the endpoint agent
    var CLASS = 'cmdb_ci_computer';
    var RULE_TABLE = 'cmdb_reconciliation_definition';

    function log(msg) { gs.info('[TMB] ' + msg); }
    function pad(value, width) { value = value + ''; while (value.length < width) value += ' '; return value; }
    function text(v) { if (v == null) return ''; return v + ''; }

    // ---------------------------------------------------------------- safety checks
    var haveEngine = false;
    if (typeof sn_cmdb != 'undefined') { if (typeof sn_cmdb.IdentificationEngine != 'undefined') haveEngine = true; }
    if (!haveEngine) { gs.error('[TMB] The identification engine is not available on this instance.'); return; }

    var rules = new GlideRecord(RULE_TABLE);
    rules.addQuery('applies_to', CLASS);
    rules.query();
    if (rules.hasNext()) {
        gs.error('[TMB] STOPPED. Nothing was changed. Reconciliation rules for computers already exist, so a test "without rules" would be meaningless. ' +
            'This script belongs before script 04. If you have already run it once, go on to script 05.');
        return;
    }
    var old = new GlideRecord('cmdb_ci_hardware');
    old.addQuery('name', 'STARTSWITH', 'zz-recon-');
    old.query();
    if (old.hasNext()) {
        gs.error('[TMB] STOPPED. Nothing was changed. Made-up devices from an earlier run are still in the CMDB (' + old.getRowCount() +
            '). That means this script has already run. Go on to script 04.');
        return;
    }
    var clash = new GlideRecord('cmdb_ci_hardware');
    clash.addQuery('serial_number', 'STARTSWITH', 'ZZRECON');
    clash.query();
    if (clash.hasNext()) { gs.error('[TMB] STOPPED. Nothing was changed. A device already uses a test serial number. Send me this line.'); return; }

    function locationId(name) {
        var l = new GlideRecord('cmn_location');
        if (l.get('name', name)) return l.getUniqueValue();
        return '';
    }
    var MANCHESTER = locationId('Tamberline Store - Manchester');
    var BRISTOL = locationId('Tamberline Store - Bristol');
    if (MANCHESTER == '') { gs.error('[TMB] Location "Tamberline Store - Manchester" not found - Project 1 must be in place.'); return; }
    if (BRISTOL == '') { gs.error('[TMB] Location "Tamberline Store - Bristol" not found - Project 1 must be in place.'); return; }

    // ---------------------------------------------------------------- talking to the engine
    function send(source, values) {
        var payload = { items: [{ className: CLASS, values: values }] };
        var raw = sn_cmdb.IdentificationEngine.createOrUpdateCI(source, JSON.stringify(payload));
        var item = JSON.parse(raw).items[0];
        var problem = '';
        if (item.errors) { if (item.errors.length > 0) problem = JSON.stringify(item.errors); }
        return { operation: text(item.operation), sysId: text(item.sysId), problem: problem };
    }
    function look(sysId) {
        var ci = new GlideRecord(CLASS);
        if (!ci.get(sysId)) return { os: '(gone)', place: '(gone)', ip: '(gone)' };
        return { os: text(ci.getValue('os_version')), place: text(ci.getDisplayValue('location')), ip: text(ci.getValue('ip_address')) };
    }
    function show(who, state) {
        log('     ' + pad(who, 34) + 'OS version = ' + pad(state.os, 22) + 'Location = ' + state.place);
    }

    // ---------------------------------------------------------------- the test
    log('================ TAMBERLINE: TWO SOURCES AND NO RULES ================');
    log('One made-up laptop, zz-recon-01. The register and the agent take turns describing it.');

    var first = send(REGISTER, { name: 'zz-recon-01', serial_number: 'ZZRECON0001', os: 'Windows', os_version: 'Windows 10 Pro 22H2',
        ip_address: '10.101.0.201', location: MANCHESTER });
    if (first.sysId == '') { gs.error('[TMB] The engine did not create the test laptop: ' + first.problem); return; }
    var id = first.sysId;
    log('---- 1. The register writes first ----');
    show('after the register:', look(id));

    send(AGENT, { name: 'zz-recon-01', serial_number: 'ZZRECON0001', os: 'Windows', os_version: 'Windows 11 Pro 24H2',
        ip_address: '10.106.2.201', location: BRISTOL });
    var afterAgent = look(id);
    log('---- 2. The agent writes second ----');
    show('after the agent:', afterAgent);
    var agentWonOs = afterAgent.os == 'Windows 11 Pro 24H2';
    var agentWonPlace = afterAgent.place.indexOf('Bristol') > -1;
    log('     The agent changed the OS version: ' + (agentWonOs ? 'yes' : 'NO') + '   (good: the machine knows its own OS)');
    log('     The agent changed the location:   ' + (agentWonPlace ? 'yes' : 'NO') + '   (bad: the laptop belongs to Manchester)');

    send(REGISTER, { name: 'zz-recon-01', serial_number: 'ZZRECON0001', os: 'Windows', os_version: 'Windows 10 Pro 22H2',
        ip_address: '10.101.0.201', location: MANCHESTER });
    var afterRegister = look(id);
    log('---- 3. The register is loaded again ----');
    show('after the register again:', afterRegister);
    var registerWonOs = afterRegister.os == 'Windows 10 Pro 22H2';
    var registerWonPlace = afterRegister.place.indexOf('Manchester') > -1;
    log('     The register put the location back:   ' + (registerWonPlace ? 'yes' : 'NO') + '   (good)');
    log('     The register put the old OS back:     ' + (registerWonOs ? 'yes' : 'NO') + '   (bad: Windows 10 is out of date)');

    var asPredicted = false;
    if (agentWonOs) { if (agentWonPlace) { if (registerWonOs) { if (registerWonPlace) asPredicted = true; } } }
    log('---- What it shows ----');
    if (asPredicted) {
        log('     With no rules, the last source to write wins on EVERY field. Each load fixed one value and broke another.');
        log('     I predicted exactly this.');
    } else {
        log('     <-- DIFFERENT from what I predicted. I expected the last writer to win on both fields each time. Send me this output.');
    }

    // ---------------------------------------------------------------- tidy up, and prepare the next test
    function remove(sysId) {
        if (gs.tableExists('alm_asset')) {
            var asset = new GlideRecord('alm_asset');
            asset.addQuery('ci', sysId);
            asset.query();
            while (asset.next()) asset.deleteRecord();
        }
        var ci = new GlideRecord(CLASS);
        if (ci.get(sysId)) ci.deleteRecord();
    }
    remove(id);

    // Three devices written by the register only, BEFORE any rule exists - exactly like your 930 real devices.
    var made = 0;
    var a = send(REGISTER, { name: 'zz-recon-11', serial_number: 'ZZRECON0011', asset_tag: 'ZZTAG11', os: 'Windows', os_version: 'Windows 10 Pro 22H2', ip_address: '10.101.0.211', location: MANCHESTER });
    if (a.sysId != '') made++;
    var b = send(REGISTER, { name: 'zz-recon-12', serial_number: 'ZZRECON0012', asset_tag: 'ZZTAG12', os: 'Windows', os_version: 'Windows 10 Pro 22H2', ip_address: '10.101.0.212', location: MANCHESTER });
    if (b.sysId != '') made++;
    var c = send(REGISTER, { name: 'zz-recon-13', asset_tag: 'ZZTAG13', os: 'Windows', os_version: 'Windows 10 Pro 22H2', location: MANCHESTER });
    if (c.sysId != '') made++;

    var left = new GlideRecord('cmdb_ci_hardware');
    left.addQuery('name', 'zz-recon-01');
    left.query();
    log('---- Housekeeping ----');
    log('     Test laptop zz-recon-01 removed: ' + (left.hasNext() ? 'NO - send me this line' : 'yes'));
    log('     Made-up devices left for the next test (zz-recon-11, 12, 13): ' + made + '   (expect 3)');
    log('RESULT: test finished. Next: script 04 creates the rules, then script 05 repeats the test and removes the made-up devices.');
})();
