/*
 * Tamberline Retail Group - Project 3 - Script 1: INSTANCE CHECK (read-only)
 * Reports how this instance is set up for a SECOND data source:
 *   - are the 930 devices from Project 2 still there, and which source does the CMDB say they came from
 *   - which tables hold the reconciliation rules (who is allowed to update which field), and what is in them
 *   - which data source names are allowed
 *   - whether the fields the endpoint agent reports (memory, processor, disk) exist here
 * It changes nothing.
 *
 * Where to run: All > System Definition > Scripts - Background  (scope: global)
 */
(function () {
    var COMPANY = 'Tamberline Retail Group';
    var STAGING = 'u_tmb_endpoint_scan';
    var OLD_STAGING = 'u_tmb_asset_import';

    function log(msg) { gs.info('[TMB] ' + msg); }
    function pad(value, width) { value = value + ''; while (value.length < width) value += ' '; return value; }
    function exists(table) { var t = new GlideRecord(table); return t.isValid(); }
    function countWhere(table, encodedQuery) {
        if (!exists(table)) return 'table missing';
        var ga = new GlideAggregate(table);
        if (encodedQuery) ga.addEncodedQuery(encodedQuery);
        ga.addAggregate('COUNT');
        ga.query();
        if (ga.next()) return ga.getAggregate('COUNT');
        return '0';
    }
    function cut(v, max) { v = v + ''; if (v.length > max) return v.substring(0, max) + '...'; return v; }

    log('================ TAMBERLINE PROJECT 3: INSTANCE CHECK ================');
    log('Build: ' + gs.getProperty('glide.buildname', '?') + ' / ' + gs.getProperty('glide.buildtag', '?'));
    log('Running as admin: ' + gs.hasRole('admin'));

    // ---- 1. Project 2 devices ----
    log('---- 1. Are the Project 2 devices still here, and where does the CMDB say they came from? ----');
    var company = new GlideRecord('core_company');
    var companyId = '';
    if (company.get('name', COMPANY)) companyId = company.getUniqueValue();
    log(pad('Company ' + COMPANY, 46) + (companyId ? 'found' : 'NOT FOUND'));
    if (companyId) {
        log(pad('Tamberline devices (hardware)', 46) + countWhere('cmdb_ci_hardware', 'company=' + companyId) + '   (expect 930)');
        log(pad('  of which computers and servers', 46) + countWhere('cmdb_ci_computer', 'company=' + companyId) + '   (expect 768)');
        var bySource = new GlideAggregate('cmdb_ci_hardware');
        bySource.addQuery('company', companyId);
        bySource.addAggregate('COUNT', 'discovery_source');
        bySource.groupBy('discovery_source');
        bySource.query();
        while (bySource.next()) {
            var src = bySource.getValue('discovery_source');
            log('     "Discovery source" on the device = ' + pad(src ? src : '(empty)', 20) + bySource.getAggregate('COUNT', 'discovery_source'));
        }
    }
    log(pad('Rows in the Project 2 staging table', 46) + countWhere(OLD_STAGING, ''));

    // ---- 2. The record of which source reported each device ----
    log('---- 2. Source records (one line per device per source that reported it) ----');
    if (!exists('sys_object_source')) {
        log('     table sys_object_source is missing');
    } else {
        log(pad('Source records in total', 46) + countWhere('sys_object_source', ''));
        var sos = new GlideAggregate('sys_object_source');
        sos.addAggregate('COUNT', 'name');
        sos.groupBy('name');
        sos.query();
        while (sos.next()) log('     source name ' + pad(sos.getValue('name'), 28) + sos.getAggregate('COUNT', 'name'));
        var one = new GlideRecord('sys_object_source');
        one.addQuery('name', 'ImportSet');
        one.setLimit(1);
        one.query();
        if (one.next()) {
            log('     example: name=' + one.getValue('name') + '  id=' + cut(one.getValue('id'), 40) + '  target_table=' + one.getValue('target_table') +
                '  last_scan=' + one.getValue('last_scan'));
        }
    }

    // ---- 3. Tables that hold reconciliation rules ----
    log('---- 3. Tables for reconciliation (which source may update which field) ----');
    var found = [];
    var tables = new GlideRecord('sys_db_object');
    // Tables whose name starts with "cmdb" and mentions reconciliation, data sources or refresh rules.
    tables.addEncodedQuery('nameSTARTSWITHcmdb^nameLIKEreconcil^ORnameLIKEdatasource^ORnameLIKEdata_source^ORnameLIKErefresh_rule^ORnameLIKEmultisource');
    tables.orderBy('name');
    tables.query();
    while (tables.next()) {
        var tn = tables.getValue('name');
        found.push(tn);
        log('     ' + pad(tn, 44) + pad(cut(tables.getValue('label'), 40), 44) + countWhere(tn, '') + ' row(s)');
    }
    if (found.length == 0) log('     none found');

    // Prints the columns of a table, then its rows (at most "maxRows").
    function describe(table, maxRows) {
        if (!exists(table)) { log('  TABLE ' + table + ': not on this instance'); return; }
        var cols = [], labels = [];
        var dict = new GlideRecord('sys_dictionary');
        dict.addQuery('name', table);
        dict.addQuery('element', '!=', '');
        dict.orderBy('element');
        dict.query();
        while (dict.next()) {
            var el = dict.getValue('element');
            if (el) {
                if (el.indexOf('sys_') != 0) {
                    cols.push(el);
                    var ref = dict.getValue('reference');
                    labels.push(el + ' (' + dict.getValue('internal_type') + (ref ? ' -> ' + ref : '') + ')');
                }
            }
        }
        log('  TABLE ' + table + ': ' + countWhere(table, '') + ' row(s)');
        log('       columns: ' + labels.join(', '));
        var row = new GlideRecord(table);
        row.setLimit(maxRows);
        row.query();
        var n = 0;
        while (row.next()) {
            n++;
            var parts = [];
            for (var c = 0; c < cols.length; c++) {
                var v = row.getDisplayValue(cols[c]);
                if (v) parts.push(cols[c] + '=' + cut(v, 70));
            }
            log('       row ' + n + ': ' + parts.join(' | '));
        }
    }
    var wanted = ['cmdb_reconciliation_definition', 'cmdb_datasource_last_update', 'cmdb_data_refresh_rule', 'cmdb_ire_data_refresh_rule'];
    var described = {}, i;
    for (i = 0; i < wanted.length; i++) {
        if (exists(wanted[i])) { describe(wanted[i], 12); described[wanted[i]] = true; }
    }
    // Any other table from the list above whose name says "definition" or "refresh": show it too.
    for (i = 0; i < found.length; i++) {
        if (!described[found[i]]) {
            var interesting = false;
            if (found[i].indexOf('definition') > -1) interesting = true;
            if (found[i].indexOf('refresh') > -1) interesting = true;
            if (interesting) describe(found[i], 12);
        }
    }

    // ---- 4. Data source names and engine settings ----
    log('---- 4. Allowed data source names, and engine settings ----');
    var sources = [];
    var choice = new GlideRecord('sys_choice');
    choice.addQuery('name', 'cmdb_ci');
    choice.addQuery('element', 'discovery_source');
    choice.addQuery('inactive', false);
    choice.addQuery('language', 'en');
    choice.orderBy('value');
    choice.query();
    while (choice.next()) sources.push(choice.getValue('value'));
    log('     allowed data source names: ' + sources.join(', '));

    var prop = new GlideRecord('sys_properties');
    prop.addEncodedQuery('nameSTARTSWITHglide.identification_engine^ORnameLIKEreconciliation^ORnameLIKEmultisource');
    prop.orderBy('name');
    prop.setLimit(60);
    prop.query();
    while (prop.next()) log('     ' + pad(prop.getValue('name'), 66) + cut(prop.getValue('value'), 40));

    // ---- 5. Fields the endpoint agent can fill ----
    log('---- 5. Fields on the Computer class that the endpoint agent reports ----');
    var fields = ['name', 'serial_number', 'model_number', 'os', 'os_version', 'ip_address', 'mac_address', 'location',
        'ram', 'cpu_count', 'cpu_core_count', 'disk_space', 'last_discovered', 'first_discovered', 'discovery_source', 'install_status'];
    var probe = new GlideRecord('cmdb_ci_computer');
    for (i = 0; i < fields.length; i++) {
        var type = '';
        if (probe.isValidField(fields[i])) {
            var el2 = probe.getElement(fields[i]);
            type = 'yes   ' + el2.getED().getInternalType() + '   label: ' + el2.getLabel();
        } else type = 'NO';
        log('     ' + pad(fields[i], 20) + type);
    }
    if (companyId) {
        log(pad('Computers that already have memory recorded', 46) + countWhere('cmdb_ci_computer', 'company=' + companyId + '^ramISNOTEMPTY') + '   (expect 0)');
        log(pad('Computers with no serial number', 46) + countWhere('cmdb_ci_computer', 'company=' + companyId + '^serial_numberISEMPTY'));
        log(pad('Computers with no IP address', 46) + countWhere('cmdb_ci_computer', 'company=' + companyId + '^ip_addressISEMPTY'));
    }

    // ---- 6. Staging table for the second source ----
    log('---- 6. Staging table for the endpoint scan ----');
    if (exists(STAGING)) {
        log(pad('Staging table ' + STAGING, 46) + 'exists, ' + countWhere(STAGING, '') + ' row(s), ' +
            countWhere('sys_import_set', 'table_name=' + STAGING) + ' load(s)   (expect 640 rows, 1 load)');
        var stage = new GlideRecord(STAGING);
        var need = ['agent_id', 'device_name', 'serial', 'vendor', 'model', 'chassis', 'os_name', 'os_build', 'ip', 'mac',
            'cpu_cores', 'ram_mb', 'disk_gb', 'site_code', 'agent_version', 'last_checkin'];
        var missing = [];
        for (i = 0; i < need.length; i++) { if (!stage.isValidField('u_' + need[i])) missing.push(need[i]); }
        log(pad('Columns from the file', 46) + (missing.length == 0 ? 'all 16 present' : 'MISSING: ' + missing.join(', ')));
    } else {
        log(pad('Staging table ' + STAGING, 46) + 'NOT CREATED YET - do guide Step 3 first');
    }
    log('RESULT: check finished. Nothing was changed. Copy every [TMB] line and send it back.');
})();
