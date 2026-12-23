/*
 * Tamberline Retail Group - Project 3 - Script 9: THE PROOF - THE REGISTER IS SENT AGAIN ON TOP
 *
 * In Project 2 the register was the only source, so whatever it said was written.
 * Since then the agent has corrected hundreds of values. If the register were loaded
 * again tomorrow, would it put its old values back? This script finds out on your real devices.
 *
 * For each of the 930 devices in the register it:
 *   1. builds the same tidy values as the Project 2 load, from the register's newest row
 *   2. counts the values that differ from the CMDB today (the old values the register would put back)
 *   3. sends them through the engine, as the register
 *   4. reads the device again and counts what really changed
 * The expected answer: hundreds of old values offered, none accepted.
 *
 * Before sending anything it checks that every difference is one the engine should refuse.
 * It stops at once if the register manages to change a value. It does not touch the staging rows.
 * If it stops for time, run it again: it continues where it left off.
 *
 * Where to run: All > System Definition > Scripts - Background  (scope: global)
 */
(function () {
    var STAGING = 'u_tmb_asset_import';
    var AGENT_STAGING = 'u_tmb_endpoint_scan';
    var COMPANY = 'Tamberline Retail Group';
    var REGISTER = 'ImportSet';
    var AGENT = 'Other Automated';
    var CLASS = 'cmdb_ci_computer';
    var RULE_TABLE = 'cmdb_reconciliation_definition';
    var HISTORY_TABLE = 'cmdb_datasource_last_update';
    var NOTE_TABLE = 'sys_user_preference';
    var NOTE_NAME = 'tmb.project3.register_sent_again';
    var TIME_BUDGET_SECONDS = 150;
    var EXPECT_DEVICES = 930;
    var W = 60;
    var COLUMNS = ['asset_tag', 'hostname', 'serial_number', 'manufacturer', 'model', 'asset_type',
        'operating_system', 'os_version', 'ip_address', 'mac_address', 'location', 'department',
        'assigned_to', 'status', 'environment', 'purchase_date', 'cost', 'last_seen'];
    // Every field that is compared before and after the register is sent.
    var WATCHED = ['name', 'company', 'short_description', 'serial_number', 'asset_tag', 'manufacturer', 'model_number', 'os', 'os_version',
        'ip_address', 'mac_address', 'location', 'department', 'install_status', 'purchase_date', 'cost', 'cost_cc',
        'ram', 'cpu_count', 'cpu_core_count', 'disk_space'];
    var LABELS = { name: 'Name', serial_number: 'Serial number', manufacturer: 'Maker', model_number: 'Model', os: 'Operating system',
        os_version: 'OS version', ip_address: 'IP address', mac_address: 'MAC address' };

    function log(msg) { gs.info('[TMB] ' + msg); }
    function pad(value, width) { value = value + ''; while (value.length < width) value += ' '; return value; }

    // ---- helpers:start (plain JavaScript, no ServiceNow calls) ----
    function text(v) { if (v == null) return ''; return v + ''; }
    function trim(v) { return text(v).replace(/^\s+/, '').replace(/\s+$/, ''); }
    function lower(v) { return trim(v).toLowerCase(); }
    function has(map, key) { return Object.prototype.hasOwnProperty.call(map, key); }

    // --- the two matching fields ---
    var PLACEHOLDERS = { 'N/A': 1, 'TBD': 1, 'UNKNOWN': 1, '-': 1 };
    function tidySerial(v) {
        var s = trim(v).replace(/^S\/N\s*/i, '').replace(/^SN:\s*/i, '');
        return trim(s);
    }
    function isPlaceholderSerial(v) {
        var s = tidySerial(v).toUpperCase();
        if (s == '') return true;
        if (has(PLACEHOLDERS, s)) return true;
        return /^0+$/.test(s);
    }
    // Empty means "no usable serial number": the engine will then match on the name.
    function cleanSerial(v) {
        if (isPlaceholderSerial(v)) return '';
        var s = tidySerial(v);
        if (/^vmware-/i.test(s)) return 'VMware-' + s.substring(7).toLowerCase();
        return s.toUpperCase();
    }
    function cleanHost(v) {
        var s = lower(v);
        var dot = s.indexOf('.');
        if (dot > 0) s = s.substring(0, dot);
        return s;
    }

    // --- one thing, one spelling ---
    var TYPES = {
        'laptop': 'Laptop', 'notebook': 'Laptop',
        'desktop': 'Desktop', 'workstation': 'Desktop', 'pc': 'Desktop',
        'pos': 'POS terminal', 'pos terminal': 'POS terminal', 'point of sale': 'POS terminal', 'till': 'POS terminal',
        'handheld': 'Handheld scanner', 'handheld scanner': 'Handheld scanner', 'scanner': 'Handheld scanner', 'mobile computer': 'Handheld scanner',
        'printer': 'Printer', 'label printer': 'Printer',
        'switch': 'Network switch', 'network switch': 'Network switch',
        'wap': 'Wireless access point', 'ap': 'Wireless access point', 'access point': 'Wireless access point', 'wireless access point': 'Wireless access point',
        'firewall': 'Firewall', 'fw': 'Firewall',
        'server': 'Server', 'srv': 'Server', 'virtual server': 'Server'
    };
    function cleanType(v) { var k = lower(v); if (has(TYPES, k)) return TYPES[k]; return ''; }

    // Which CMDB class each type goes into on this instance.
    // There is no POS or handheld class here, so both are stored as computers.
    // ESXi hosts go in the general Server class: the ESX class is matched on a value a spreadsheet does not have.
    function classFor(type, os) {
        if (type == 'Server') {
            var o = lower(os);
            if (o == 'linux') return 'cmdb_ci_linux_server';
            if (o == 'windows') return 'cmdb_ci_win_server';
            return 'cmdb_ci_server';
        }
        if (type == 'Network switch') return 'cmdb_ci_ip_switch';
        if (type == 'Firewall') return 'cmdb_ci_ip_firewall';
        if (type == 'Wireless access point') return 'cmdb_ci_wap_network';
        if (type == 'Printer') return 'cmdb_ci_printer';
        if (type == '') return '';
        return 'cmdb_ci_computer';
    }

    var MAKERS = [['aruba', 'Aruba'], ['hpe', 'HPE'], ['hewlett', 'HP'], ['hp', 'HP'], ['dell', 'Dell'], ['lenovo', 'Lenovo'],
        ['apple', 'Apple'], ['toshiba', 'Toshiba'], ['zebra', 'Zebra'], ['cisco', 'Cisco'], ['ncr', 'NCR'],
        ['vmware', 'VMware'], ['brother', 'Brother'], ['fortinet', 'Fortinet']];
    function cleanMaker(v) {
        var s = lower(v);
        for (var i = 0; i < MAKERS.length; i++) { if (s.indexOf(MAKERS[i][0]) > -1) return MAKERS[i][1]; }
        return '';
    }

    var DEPARTMENTS = {
        'retail operations': 'Retail Operations', 'retail ops': 'Retail Operations', 'stores': 'Retail Operations',
        'information technology': 'Information Technology', 'info tech': 'Information Technology', 'it': 'Information Technology', 'i.t.': 'Information Technology',
        'supply chain': 'Supply Chain', 'logistics': 'Supply Chain', 'supply chain & logistics': 'Supply Chain',
        'human resources': 'Human Resources', 'hr': 'Human Resources', 'people team': 'Human Resources',
        'customer service': 'Customer Service', 'customer services': 'Customer Service', 'cs': 'Customer Service',
        'finance': 'Finance', 'fin': 'Finance', 'finance & accounting': 'Finance',
        'marketing': 'Marketing', 'mktg': 'Marketing',
        'e-commerce': 'E-commerce', 'ecommerce': 'E-commerce', 'online': 'E-commerce'
    };
    function cleanDepartment(v) { var k = lower(v); if (has(DEPARTMENTS, k)) return DEPARTMENTS[k]; return ''; }

    // 1 = Installed, 6 = In Stock, 7 = Retired (the standard Install status values)
    var STATUSES = {
        'in use': '1', 'active': '1', 'deployed': '1',
        'in stock': '6', 'stock': '6', 'spare': '6', 'in storage': '6',
        'retired': '7', 'disposed': '7', 'decommissioned': '7'
    };
    function cleanStatus(v) { var k = lower(v); if (has(STATUSES, k)) return STATUSES[k]; return ''; }

    var CITIES = ['Manchester', 'Leeds', 'Birmingham', 'Liverpool', 'Sheffield', 'Bristol', 'Newcastle', 'Nottingham',
        'Glasgow', 'Edinburgh', 'Cardiff', 'London'];
    // Returns one of the 15 real location names, or '' when the value is not recognised.
    function cleanLocation(v) {
        var s = lower(v), i;
        if (s == '') return '';
        if (s.indexOf('hq') > -1) return 'Tamberline HQ - Manchester';
        if (s == 'head office') return 'Tamberline HQ - Manchester';
        if (s.indexOf('data cent') > -1) return 'Tamberline Data Centre - Leeds';
        if (s == 'leeds dc') return 'Tamberline Data Centre - Leeds';
        if (s == 'lds-dc1') return 'Tamberline Data Centre - Leeds';
        if (s.indexOf('distribution') > -1) return 'Tamberline Distribution Centre - Birmingham';
        if (s == 'birmingham dc') return 'Tamberline Distribution Centre - Birmingham';
        if (s == 'bhm-dist') return 'Tamberline Distribution Centre - Birmingham';
        for (i = 0; i < CITIES.length; i++) {
            var city = CITIES[i].toLowerCase();
            if (s == 'str-' + city.substring(0, 3)) return 'Tamberline Store - ' + CITIES[i];
            if (s.indexOf(city) > -1) return 'Tamberline Store - ' + CITIES[i];
        }
        return '';
    }

    // --- values with a fixed format ---
    function cleanIp(v) {
        var s = lower(v);
        if (s == '0.0.0.0') return '';
        var parts = s.split('.');
        if (parts.length != 4) return '';
        for (var i = 0; i < 4; i++) {
            if (!/^\d{1,3}$/.test(parts[i])) return '';
            if (parseInt(parts[i], 10) > 255) return '';
        }
        return s;
    }
    function cleanMac(v) {
        var hex = text(v).replace(/[^0-9a-fA-F]/g, '').toUpperCase();
        if (hex.length != 12) return '';
        var out = [];
        for (var i = 0; i < 12; i += 2) out.push(hex.substring(i, i + 2));
        return out.join(':');
    }
    function cleanCost(v) {
        var s = trim(v).replace(/gbp/i, '').replace(/,/g, '').replace(/\s/g, '');
        if (/^\d+(\.\d+)?$/.test(s)) return s;
        return '';
    }
    var MONTHS = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
    function two(n) { n = n + ''; if (n.length < 2) return '0' + n; return n; }
    function makeDate(y, m, d) {
        if (m < 1) return ''; if (m > 12) return ''; if (d < 1) return ''; if (d > 31) return '';
        return y + '-' + two(m) + '-' + two(d);
    }
    // Any of the four ways dates are written in the file -> 2024-03-22. '' when it cannot be read.
    function cleanDate(v) {
        var s = trim(v), m;
        m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
        if (m) return makeDate(m[1], parseInt(m[2], 10), parseInt(m[3], 10));
        m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(s);
        if (m) return makeDate(m[3], parseInt(m[2], 10), parseInt(m[1], 10));
        m = /^(\d{2})-(\d{2})-(\d{4})$/.exec(s);
        if (m) return makeDate(m[3], parseInt(m[1], 10), parseInt(m[2], 10));
        m = /^(\d{1,2}) ([A-Za-z]{3}) (\d{4})$/.exec(s);
        if (m) {
            var mon = m[2].toLowerCase();
            if (has(MONTHS, mon)) return makeDate(m[3], MONTHS[mon], parseInt(m[1], 10));
        }
        return '';
    }

    // Turns one raw row into a tidy device. "left" lists what was left out, and why.
    function tidyRow(row, thisYear) {
        var d = { left: [] };
        d.name = cleanHost(row.hostname);
        d.serial = cleanSerial(row.serial_number);
        if (d.serial == '') d.left.push('no usable serial number');
        d.type = cleanType(row.asset_type);
        d.className = classFor(d.type, row.operating_system);
        d.tag = trim(row.asset_tag).toUpperCase();
        d.maker = cleanMaker(row.manufacturer);
        if (d.maker == '') d.left.push('maker not recognised');
        d.model = trim(row.model);
        d.os = trim(row.operating_system);
        d.osVersion = trim(row.os_version);
        d.ip = cleanIp(row.ip_address);
        if (d.ip == '') {
            var rawIp = lower(row.ip_address);
            if (rawIp != '') { if (rawIp != 'dhcp') d.left.push('invalid IP address'); }
        }
        d.mac = cleanMac(row.mac_address);
        d.location = cleanLocation(row.location);
        if (d.location == '') d.left.push('location not recognised');
        d.department = cleanDepartment(row.department);
        if (d.department == '') d.left.push('department not recognised');
        d.status = cleanStatus(row.status);
        d.cost = cleanCost(row.cost);
        d.purchased = cleanDate(row.purchase_date);
        if (d.purchased != '') {
            if (parseInt(d.purchased.substring(0, 4), 10) > thisYear) { d.purchased = ''; d.left.push('purchase date in the future'); }
        }
        d.lastSeen = cleanDate(row.last_seen);
        return d;
    }

    // Finds asset tags that sit on more than one device, so they can be left out.
    // Two rows are the same device when they share a tidy serial number or a tidy hostname.
    function sharedTags(rows) {
        var parent = [], bySerial = {}, byHost = {}, i, key;
        function find(x) { while (parent[x] != x) { parent[x] = parent[parent[x]]; x = parent[x]; } return x; }
        function join(a, b) { a = find(a); b = find(b); if (a != b) parent[b] = a; }
        for (i = 0; i < rows.length; i++) {
            parent[i] = i;
            var s = cleanSerial(rows[i].serial_number).toUpperCase(), h = cleanHost(rows[i].hostname);
            if (s != '') { key = '_' + s; if (has(bySerial, key)) join(bySerial[key], i); else bySerial[key] = i; }
            if (h != '') { key = '_' + h; if (has(byHost, key)) join(byHost[key], i); else byHost[key] = i; }
        }
        var owners = {}, shared = {};
        for (i = 0; i < rows.length; i++) {
            var tag = trim(rows[i].asset_tag).toUpperCase();
            if (tag != '') {
                var root = find(i);
                if (!has(owners, tag)) owners[tag] = root;
                else if (owners[tag] != root) shared[tag] = 1;
            }
        }
        return shared;
    }
    // ---- helpers:end ----

    // ---------------------------------------------------------------- checks before anything is sent
    var haveEngine = false;
    if (typeof sn_cmdb != 'undefined') { if (typeof sn_cmdb.IdentificationEngine != 'undefined') haveEngine = true; }
    if (!haveEngine) { gs.error('[TMB] The identification engine is not available on this instance.'); return; }

    var company = new GlideRecord('core_company');
    if (!company.get('name', COMPANY)) { gs.error('[TMB] Company not found - Projects 1 and 2 must be in place first.'); return; }
    var companyId = company.getUniqueValue();

    var probe = new GlideRecord(STAGING);
    if (!probe.isValid()) { gs.error('[TMB] Staging table ' + STAGING + ' does not exist. This script needs the Project 2 rows.'); return; }
    var sets = new GlideRecord('sys_import_set');
    sets.addQuery('table_name', STAGING);
    sets.orderByDesc('sys_created_on');
    sets.query();
    if (!sets.next()) { gs.error('[TMB] Nothing has been loaded into ' + STAGING + '.'); return; }
    var setId = sets.getUniqueValue();
    // Dates are judged against the year the register was loaded, so the tidy values come out exactly as they did then.
    var loadYear = parseInt(text(sets.getValue('sys_created_on')).substring(0, 4), 10);

    var rules = new GlideRecord(RULE_TABLE);
    rules.addQuery('applies_to', CLASS);
    rules.addQuery('active', true);
    rules.query();
    if (rules.getRowCount() != 4) { gs.error('[TMB] STOPPED. Nothing was sent. Expected 4 active rules for computers but found ' + rules.getRowCount() + '. Send me this line.'); return; }

    var scan = new GlideRecord(AGENT_STAGING);
    if (!scan.isValid()) { gs.error('[TMB] STOPPED. Nothing was sent. The agent\'s staging table does not exist. Do guide Steps 3 to 13 first.'); return; }
    var HANDLED = { inserted: 1, updated: 1, ignored: 1 };
    var scanTotal = 0, scanHandled = 0;
    scan.query();
    while (scan.next()) { scanTotal++; if (has(HANDLED, text(scan.getValue('sys_import_state')))) scanHandled++; }
    if (scanTotal == 0) { gs.error('[TMB] STOPPED. Nothing was sent. The agent\'s file has not been loaded. Do guide Steps 3 to 13 first.'); return; }
    if (scanHandled != scanTotal) {
        gs.error('[TMB] STOPPED. Nothing was sent. The agent load is not finished (' + scanHandled + ' of ' + scanTotal + ' rows handled). Run script 07 until it says FINISHED, then script 08.');
        return;
    }

    var zz = new GlideRecord('cmdb_ci_hardware');
    zz.addQuery('name', 'STARTSWITH', 'zz-recon-');
    zz.query();
    if (zz.hasNext()) { gs.error('[TMB] STOPPED. Nothing was sent. Made-up test devices are still in the CMDB. Send me this line.'); return; }

    // ---------------------------------------------------------------- the register: newest row for each device
    var rows = [], c, i, f;
    var gr = new GlideRecord(STAGING);
    gr.addQuery('sys_import_set', setId);
    gr.orderBy('sys_import_row');
    gr.query();
    while (gr.next()) {
        var row = { target: text(gr.getValue('sys_target_sys_id')), order: rows.length };
        for (c = 0; c < COLUMNS.length; c++) row[COLUMNS[c]] = gr.getValue('u_' + COLUMNS[c]);
        rows.push(row);
    }
    var shared = sharedTags(rows);
    var withTarget = [], noTarget = 0;
    for (i = 0; i < rows.length; i++) {
        rows[i].device = tidyRow(rows[i], loadYear);
        if (rows[i].target != '') withTarget.push(rows[i]); else noTarget++;
    }
    // Same order as the Project 2 load: oldest first, so the last row seen for a device is its newest.
    withTarget.sort(function (a, b) {
        var x = a.device.lastSeen, y = b.device.lastSeen;
        if (x < y) return -1;
        if (x > y) return 1;
        return a.order - b.order;
    });
    var lastFor = {}, devices = [];
    for (i = 0; i < withTarget.length; i++) lastFor[withTarget[i].target] = i;
    for (i = 0; i < withTarget.length; i++) { if (lastFor[withTarget[i].target] == i) devices.push(withTarget[i]); }
    if (devices.length == 0) { gs.error('[TMB] STOPPED. Nothing was sent. No row of the register is linked to a device. Send me this line.'); return; }

    // ---------------------------------------------------------------- what the CMDB holds today
    function note(map, key) { map[key] = (has(map, key) ? map[key] : 0) + 1; }
    var fieldCache = {};
    function hasField(className, field) {
        var key = className + '.' + field;
        if (!has(fieldCache, key)) { var p = new GlideRecord(className); fieldCache[key] = p.isValidField(field); }
        return fieldCache[key];
    }
    // One device, read from its own class so that every field is visible.
    function readCi(id) {
        var base = new GlideRecord('cmdb_ci_hardware');
        if (!base.get(id)) return null;
        var cls = text(base.getValue('sys_class_name'));
        var rec = new GlideRecord(cls);
        if (!rec.get(id)) return null;
        var out = { sys_class_name: cls, discovery_source: text(rec.getValue('discovery_source')) }, w;
        for (w = 0; w < WATCHED.length; w++) out[WATCHED[w]] = hasField(cls, WATCHED[w]) ? text(rec.getValue(WATCHED[w])) : '';
        return out;
    }
    function sameValue(field, a, b) {
        if (field == 'cost') {
            if (a == '') return b == '';
            if (b == '') return false;
            return parseFloat(a) == parseFloat(b);
        }
        return a == b;
    }

    // Which device holds each name, serial number and MAC address (to be sure the engine can only pick the right one).
    var holders = { name: {}, serial_number: {}, mac_address: {} }, totalBefore = 0;
    function hold(kind, value, id) {
        var key = '_' + lower(value);
        if (key == '_') return;
        if (!has(holders[kind], key)) holders[kind][key] = [];
        holders[kind][key].push(id);
    }
    var all = new GlideRecord('cmdb_ci_hardware');
    all.addQuery('company', companyId);
    all.query();
    while (all.next()) {
        totalBefore++;
        hold('name', all.getValue('name'), all.getUniqueValue());
        hold('serial_number', all.getValue('serial_number'), all.getUniqueValue());
        hold('mac_address', all.getValue('mac_address'), all.getUniqueValue());
    }
    // True when the wanted device matches on more of name / serial number / MAC address than any other device.
    function clearWinner(values, target) {
        var scores = {}, kinds = ['name', 'serial_number', 'mac_address'], k, n, mine = 0, best = 0, id;
        for (k = 0; k < kinds.length; k++) {
            if (has(values, kinds[k])) {
                var key = '_' + lower(values[kinds[k]]);
                if (has(holders[kinds[k]], key)) {
                    var list = holders[kinds[k]][key], seen = {};
                    for (n = 0; n < list.length; n++) { if (!has(seen, list[n])) { seen[list[n]] = true; note(scores, list[n]); } }
                }
            }
        }
        for (id in scores) {
            if (has(scores, id)) {
                if (id == target) mine = scores[id];
                else if (scores[id] > best) best = scores[id];
            }
        }
        return mine > best;
    }

    // The engine's logbook: every fact the agent wrote last.
    var agentWrote = {};
    var hist = new GlideRecord(HISTORY_TABLE);
    hist.addQuery('discovery_source', AGENT);
    hist.query();
    while (hist.next()) agentWrote[text(hist.getValue('record')) + '|' + text(hist.getValue('attribute'))] = true;

    // ---------------------------------------------------------------- reference records (looked up, never created here)
    function idByName(table, name) {
        var ref = new GlideRecord(table);
        if (ref.get('name', name)) return ref.getUniqueValue();
        return '';
    }
    var locationIds = {}, departmentIds = {}, makerIds = {};
    var MAKER_NAMES = {
        'Dell': ['Dell Inc.', 'Dell'], 'Lenovo': ['Lenovo'], 'HP': ['HP', 'Hewlett-Packard', 'HP Inc.'], 'Apple': ['Apple', 'Apple Inc.'],
        'Toshiba': ['Toshiba'], 'Zebra': ['Zebra Technologies', 'Zebra'], 'Cisco': ['Cisco', 'Cisco Systems', 'Cisco Systems, Inc.'],
        'NCR': ['NCR'], 'Aruba': ['Aruba Networks', 'Aruba'], 'VMware': ['VMware', 'VMware, Inc.'], 'Brother': ['Brother'],
        'Fortinet': ['Fortinet'], 'HPE': ['Hewlett Packard Enterprise', 'HPE']
    };
    function locationId(name) {
        if (!has(locationIds, name)) locationIds[name] = idByName('cmn_location', name);
        return locationIds[name];
    }
    function departmentId(name) {
        if (!has(departmentIds, name)) departmentIds[name] = idByName('cmn_department', name);
        return departmentIds[name];
    }
    function makerId(maker) {
        if (has(makerIds, maker)) return makerIds[maker];
        var id = '', tries = MAKER_NAMES[maker], t;
        for (t = 0; t < tries.length; t++) { if (id == '') id = idByName('core_company', tries[t]); }
        if (id == '') id = idByName('core_company', maker);
        makerIds[maker] = id;
        return id;
    }
    // The values the Project 2 load sent for this device. The "last seen" date is left out: it says when, not what.
    function build(d, cls) {
        var values = { name: d.name, company: companyId, short_description: d.type };
        function put(field, value) {
            if (value == '') return;
            if (hasField(cls, field)) values[field] = value;
        }
        put('serial_number', d.serial);
        if (d.tag != '') { if (!has(shared, d.tag)) put('asset_tag', d.tag); }
        if (d.maker != '') put('manufacturer', makerId(d.maker));
        put('model_number', d.model);
        put('os', d.os);
        put('os_version', d.osVersion);
        put('ip_address', d.ip);
        put('mac_address', d.mac);
        if (d.location != '') put('location', locationId(d.location));
        if (d.department != '') put('department', departmentId(d.department));
        put('install_status', d.status);
        put('purchase_date', d.purchased);
        if (d.cost != '') { put('cost', d.cost); put('cost_cc', 'GBP'); }
        return values;
    }

    // ---------------------------------------------------------------- look before sending: what would the register change?
    var plan = [], offeredBy = {}, offered = 0, unguarded = [], unclear = [], gone = 0, renamed = 0;
    for (i = 0; i < devices.length; i++) {
        var d0 = devices[i].device, target0 = devices[i].target;
        var item0 = { name: d0.name, target: target0, before: readCi(target0), values: null, skip: false };
        if (item0.before == null) { gone++; item0.skip = true; }
        else if (item0.before.company != companyId) { gone++; item0.skip = true; }
        else {
            item0.values = build(d0, item0.before.sys_class_name);
            for (f in item0.values) {
                if (has(item0.values, f)) {
                    if (!sameValue(f, item0.values[f], item0.before[f])) {
                        if (has(agentWrote, target0 + '|' + f)) { offered++; note(offeredBy, f); }
                        else unguarded.push(d0.name + ': ' + f + ' is "' + item0.before[f] + '", the register says "' + item0.values[f] + '"');
                    }
                }
            }
            if (d0.name != item0.before.name) renamed++;
            if (!clearWinner(item0.values, target0)) { unclear.push(d0.name); item0.skip = true; }
        }
        plan.push(item0);
    }

    log('================ TAMBERLINE: THE REGISTER IS SENT AGAIN (THE PROOF) ================');
    if (unguarded.length > 0) {
        gs.error('[TMB] STOPPED. Nothing was sent. ' + unguarded.length + ' value(s) in the register differ from the CMDB and the agent never wrote them, ' +
            'so the engine would let the register change them: ' + unguarded.slice(0, 8).join('; ') + '. Send me this line.');
        return;
    }

    // ---------------------------------------------------------------- the note that lets a second run carry on
    var KEYS = ['next', 'sent', 'created', 'wrong', 'errors', 'notFound', 'updated', 'unchanged', 'through', 'relabelled', 'refusedDevices'];
    function noteRecord() {
        var p = new GlideRecord(NOTE_TABLE);
        p.addQuery('name', NOTE_NAME);
        p.addQuery('user', gs.getUserID());
        p.query();
        return p;
    }
    function writeNote(state) {
        var parts = [], k;
        for (k = 0; k < KEYS.length; k++) parts.push(state[KEYS[k]]);
        var p = noteRecord();
        if (p.next()) { p.setValue('value', parts.join(',')); p.update(); }
        else {
            p = new GlideRecord(NOTE_TABLE);
            p.initialize();
            p.setValue('name', NOTE_NAME);
            p.setValue('user', gs.getUserID());
            p.setValue('value', parts.join(','));
            p.insert();
        }
    }
    function clearNote() { var p = noteRecord(); while (p.next()) p.deleteRecord(); }
    function freshState() { var s = {}, k; for (k = 0; k < KEYS.length; k++) s[KEYS[k]] = 0; return s; }

    var st = freshState(), resumed = false, k;
    var saved = noteRecord();
    if (saved.next()) {
        var parts = text(saved.getValue('value')).split(',');
        if (parts.length == KEYS.length) {
            resumed = true;
            for (k = 0; k < KEYS.length; k++) {
                st[KEYS[k]] = parseInt(parts[k], 10);
                if (isNaN(st[KEYS[k]])) resumed = false;
            }
        }
        if (resumed) { if (st.next >= plan.length) resumed = false; }
        if (resumed) { if (st.next < 1) resumed = false; }
        if (!resumed) st = freshState();
    }
    // An earlier run stopped because something went wrong. Do not carry on until it has been looked at.
    if (st.through + st.created + st.wrong > 0) {
        gs.error('[TMB] STOPPED. Nothing was sent. An earlier run of this script stopped because the register changed a value or the engine picked the wrong device. ' +
            'Send me the output of that earlier run before running this again.');
        return;
    }

    log(pad('Rows in the register', W + 6) + rows.length);
    log(pad('Devices they describe (the newest row of each is sent)', W + 6) + devices.length + '   (expect ' + EXPECT_DEVICES + ')');
    if (resumed) log('Continuing an earlier run: ' + st.next + ' device(s) were already sent.');

    // ---------------------------------------------------------------- send
    function firstItem(raw) {
        var answer = JSON.parse(raw);
        if (answer) { if (answer.items) { if (answer.items.length > 0) return answer.items[0]; } }
        return null;
    }
    function payload(item) { return JSON.stringify({ items: [{ className: item.before.sys_class_name, values: item.values }] }); }

    // identifyCI asks the engine "which device is this?" without writing anything.
    var canAsk = false;
    for (i = st.next; i < plan.length; i++) {
        if (!plan[i].skip) {
            try {
                var trial = firstItem(sn_cmdb.IdentificationEngine.identifyCI(payload(plan[i])));
                if (trial != null) { if (text(trial.operation) != '') canAsk = true; }
            } catch (e0) { canAsk = false; }
            break;
        }
    }

    var started = new Date().getTime(), stoppedForTime = false, halted = '', refusedBy = {}, notFoundNames = [], errorNames = [];
    for (i = st.next; i < plan.length; i++) {
        if ((new Date().getTime() - started) / 1000 > TIME_BUDGET_SECONDS) { stoppedForTime = true; break; }
        var item = plan[i];
        if (!item.skip) {
            var go = true;
            if (canAsk) {
                var guess = null;
                try { guess = firstItem(sn_cmdb.IdentificationEngine.identifyCI(payload(item))); } catch (e1) { guess = null; }
                if (guess == null) go = false;
                else {
                    if (text(guess.operation) == 'INSERT') go = false;
                    if (text(guess.sysId) != item.target) go = false;
                }
                if (!go) { st.notFound++; notFoundNames.push(item.name); }
            }
            if (go) {
                var reply = null, problem = '';
                try { reply = firstItem(sn_cmdb.IdentificationEngine.createOrUpdateCI(REGISTER, payload(item))); } catch (e2) { problem = 'engine error: ' + e2; }
                if (reply == null) { if (problem == '') problem = 'the engine gave no answer'; }
                else if (reply.errors) { if (reply.errors.length > 0) problem = text(reply.errors[0].error) + ' ' + text(reply.errors[0].message); }

                if (problem != '') { st.errors++; errorNames.push(item.name + ' (' + problem.substring(0, 80) + ')'); }
                else {
                    var op = text(reply.operation), m;
                    if (op == 'INSERT') { st.created++; halted = item.name + ': the engine created a NEW device (sys_id ' + text(reply.sysId) + ') instead of finding the existing one'; }
                    else if (text(reply.sysId) != item.target) { st.wrong++; halted = item.name + ': the engine matched a different device (sys_id ' + text(reply.sysId) + ')'; }
                    else {
                        st.sent++;
                        if (op == 'NO_CHANGE') st.unchanged++; else st.updated++;
                        if (reply.maskedAttributes) {
                            if (reply.maskedAttributes.length > 0) st.refusedDevices++;
                            for (m = 0; m < reply.maskedAttributes.length; m++) note(refusedBy, text(reply.maskedAttributes[m]));
                        }
                        var after = readCi(item.target), changed = [], w;
                        if (after == null) halted = item.name + ': the device could not be read after sending';
                        else {
                            if (after.sys_class_name != item.before.sys_class_name) changed.push('class');
                            for (w = 0; w < WATCHED.length; w++) { if (after[WATCHED[w]] != item.before[WATCHED[w]]) changed.push(WATCHED[w]); }
                            if (after.discovery_source != item.before.discovery_source) st.relabelled++;
                            if (changed.length > 0) {
                                st.through += changed.length;
                                halted = item.name + ': the register changed ' + changed.join(', ') + ' (for example ' + changed[0] + ' was "' +
                                    item.before[changed[0]] + '" and is now "' + after[changed[0]] + '")';
                            }
                        }
                    }
                }
            }
        }
        st.next = i + 1;
        if (halted != '') break;
        if (st.next % 25 == 0) writeNote(st);
    }
    var finished = false;
    if (halted == '') { if (!stoppedForTime) finished = true; }
    if (finished) clearNote(); else writeNote(st);

    // ---------------------------------------------------------------- report
    var problems = 0;
    function check(label, value, expected) {
        var ok = (value == expected);
        if (!ok) problems++;
        log((ok ? 'OK    ' : 'CHECK ') + pad(label, W) + pad(value, 7) + '(expect ' + expected + ')');
    }
    function info(label, value) { log('Info  ' + pad(label, W) + value); }

    log('---- 1. The old values the register still holds ----');
    info('Values in the register that differ from the CMDB today', offered);
    var shown = {};
    for (f in LABELS) { if (has(LABELS, f)) { if (has(offeredBy, f)) { info('     ' + LABELS[f], offeredBy[f]); shown[f] = true; } } }
    for (f in offeredBy) { if (has(offeredBy, f)) { if (!has(shown, f)) info('     ' + f, offeredBy[f]); } }
    info('Devices the agent renamed (old name still in the register)', renamed);
    info('All of these were last written by the agent', 'yes');

    log('---- 2. What was sent' + (finished ? '' : ' so far') + ' ----');
    if (finished) check('Devices sent to the engine, as the register', st.sent, devices.length);
    else info('Devices sent to the engine, as the register', st.sent + ' of ' + devices.length);
    check('New devices created by mistake', st.created, 0);
    check('Matched to a different device', st.wrong, 0);
    check('Devices the engine would not find again (not sent)', st.notFound + unclear.length + gone, 0);
    check('Errors', st.errors, 0);
    if (!canAsk) info('Dry run before each device', 'not available on this instance; each device was checked after sending');

    log('---- 3. What the engine did ----');
    check('Old values that got through', st.through, 0);
    info('Engine answered "no change"', st.unchanged);
    info('Engine answered "updated"', st.updated);
    info('Devices where the engine reported refusing a value', st.refusedDevices);
    for (f in refusedBy) { if (has(refusedBy, f)) info('     refused: ' + f + (resumed ? ' (this run only)' : ''), refusedBy[f]); }
    info('Devices whose "Discovery source" label changed', st.relabelled);

    var totalAfter = new GlideAggregate('cmdb_ci_hardware');
    totalAfter.addQuery('company', companyId);
    totalAfter.addAggregate('COUNT');
    totalAfter.query();
    var nowCount = 0;
    if (totalAfter.next()) nowCount = parseInt(totalAfter.getAggregate('COUNT'), 10);
    check('Tamberline devices in the CMDB (was ' + totalBefore + ')', nowCount, totalBefore);

    if (unclear.length > 0) log('Not sent, because another device shares a name, serial number or MAC address: ' + unclear.slice(0, 10).join(', '));
    if (notFoundNames.length > 0) log('Not sent, because the engine would pick a different device: ' + notFoundNames.slice(0, 10).join(', '));
    if (errorNames.length > 0) log('Errors: ' + errorNames.slice(0, 5).join('; '));
    if (gone > 0) log('Devices from Project 2 that are no longer in the CMDB: ' + gone);
    if (noTarget > 0) log('Rows of the register that Project 2 never linked to a device: ' + noTarget);

    if (halted != '') { gs.error('[TMB] STOPPED after ' + st.sent + ' device(s). ' + halted + '. Do not run it again. Send me this output.'); return; }
    if (stoppedForTime) { log('RESULT: NOT FINISHED. ' + st.next + ' of ' + plan.length + ' devices done. It stopped for time. Run this script again; it continues where it left off.'); return; }
    if (problems == 0) log('RESULT: the register offered ' + offered + ' old values and the engine accepted none. Loading the register again cannot undo the agent\'s work.');
    else log('RESULT: finished, but ' + problems + ' line(s) say CHECK. Send me this output.');
})();
