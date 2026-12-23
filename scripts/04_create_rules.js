/*
 * Tamberline Retail Group - Project 3 - Script 4: CREATE THE RECONCILIATION RULES
 *
 * Writes down, for computers and servers, which source is trusted for which field.
 * A lower priority number means MORE trusted.
 *
 *   Technical facts (what the machine knows about itself)
 *        1st: the endpoint agent      2nd: the asset register
 *   Business facts (what only people know)
 *        1st: the asset register      2nd: the endpoint agent, for location and type of device only
 *
 * "2nd" means: may supply the value only while the 1st source has never spoken.
 * It is safe to run again: a rule that already exists is left alone, or corrected if its fields were changed.
 * It does not touch any device.
 *
 * Where to run: All > System Definition > Scripts - Background  (scope: global)
 */
(function () {
    var REGISTER = 'ImportSet';
    var AGENT = 'Other Automated';
    var CLASS = 'cmdb_ci_computer';
    var RULE_TABLE = 'cmdb_reconciliation_definition';

    var TECHNICAL = 'name,serial_number,manufacturer,model_number,os,os_version,ip_address,mac_address,ram,cpu_count,cpu_core_count,disk_space';
    var BUSINESS = 'location,department,install_status,asset_tag,purchase_date,cost,cost_cc,short_description';

    // ServiceNow gives each rule its own name ("Computer rule by ImportSet"), so a rule is recognised
    // by its class, its source and its priority, never by its name.
    var RULES = [
        { label: 'Technical facts: endpoint agent first', source: AGENT, priority: 100, attributes: TECHNICAL },
        { label: 'Technical facts: asset register second', source: REGISTER, priority: 200, attributes: TECHNICAL },
        { label: 'Business facts: asset register first', source: REGISTER, priority: 100, attributes: BUSINESS },
        { label: 'Location and type: endpoint agent second', source: AGENT, priority: 200, attributes: 'location,short_description' }
    ];
    function planned(source, priority) {
        for (var r = 0; r < RULES.length; r++) {
            if (RULES[r].source == source) { if (RULES[r].priority + '' == priority + '') return RULES[r]; }
        }
        return null;
    }

    function log(msg) { gs.info('[TMB] ' + msg); }
    function pad(value, width) { value = value + ''; while (value.length < width) value += ' '; return value; }
    function text(v) { if (v == null) return ''; return v + ''; }

    // ---------------------------------------------------------------- checks before anything is written
    var probe = new GlideRecord(RULE_TABLE);
    if (!probe.isValid()) { gs.error('[TMB] Table ' + RULE_TABLE + ' is not on this instance.'); return; }
    var needed = ['name', 'applies_to', 'attributes', 'discovery_source', 'priority', 'active'], i;
    for (i = 0; i < needed.length; i++) {
        if (!probe.isValidField(needed[i])) { gs.error('[TMB] STOPPED. Nothing was changed. The rule table has no column "' + needed[i] + '". Send me this line.'); return; }
    }
    function sourceAllowed(value) {
        var choice = new GlideRecord('sys_choice');
        choice.addQuery('name', 'cmdb_ci');
        choice.addQuery('element', 'discovery_source');
        choice.addQuery('value', value);
        choice.addQuery('inactive', false);
        choice.query();
        return choice.hasNext();
    }
    if (!sourceAllowed(REGISTER)) { gs.error('[TMB] STOPPED. Nothing was changed. Data source name "' + REGISTER + '" is not allowed on this instance.'); return; }
    if (!sourceAllowed(AGENT)) { gs.error('[TMB] STOPPED. Nothing was changed. Data source name "' + AGENT + '" is not allowed on this instance.'); return; }

    // A rule may only name fields that exist on the Computer class. Any that do not exist are left out and reported.
    var computer = new GlideRecord(CLASS), missing = [];
    function existing(list) {
        var parts = list.split(','), keep = [], p;
        for (p = 0; p < parts.length; p++) {
            if (computer.isValidField(parts[p])) keep.push(parts[p]);
            else if (missing.join(',').indexOf(parts[p]) == -1) missing.push(parts[p]);
        }
        return keep.join(',');
    }
    for (i = 0; i < RULES.length; i++) RULES[i].attributes = existing(RULES[i].attributes);

    // Somebody else's rule on computers would mix with ours. Report it instead of guessing.
    var foreign = new GlideRecord(RULE_TABLE);
    foreign.addQuery('applies_to', 'IN', 'cmdb_ci,cmdb_ci_hardware,cmdb_ci_computer,cmdb_ci_server,cmdb_ci_linux_server,cmdb_ci_win_server');
    foreign.query();
    var others = [], seen = {};
    while (foreign.next()) {
        var ours = null;
        if (text(foreign.getValue('applies_to')) == CLASS) ours = planned(text(foreign.getValue('discovery_source')), text(foreign.getValue('priority')));
        var what = text(foreign.getValue('name')) + ' (' + text(foreign.getValue('applies_to')) + ', ' + text(foreign.getValue('discovery_source')) +
            ', priority ' + text(foreign.getValue('priority')) + ')';
        if (ours == null) others.push(what);
        else {
            var key = ours.source + '/' + ours.priority;
            if (seen[key]) others.push('a second copy of ' + what);
            seen[key] = true;
        }
    }
    if (others.length > 0) {
        gs.error('[TMB] STOPPED. Nothing was changed. Rules that are not part of the plan apply to computers: ' + others.join('; ') + '. Send me this line.');
        return;
    }

    // ---------------------------------------------------------------- create or correct
    var created = 0, corrected = 0, unchanged = 0;
    for (i = 0; i < RULES.length; i++) {
        var want = RULES[i];
        var rule = new GlideRecord(RULE_TABLE);
        rule.addQuery('applies_to', CLASS);
        rule.addQuery('discovery_source', want.source);
        rule.addQuery('priority', want.priority);
        rule.query();
        if (rule.next()) {
            var differs = false;
            if (text(rule.getValue('attributes')) != want.attributes) differs = true;
            if (text(rule.getValue('active')) != '1') { if (text(rule.getValue('active')) != 'true') differs = true; }
            if (differs) {
                rule.setValue('attributes', want.attributes);
                rule.setValue('active', true);
                rule.update();
                corrected++;
            } else unchanged++;
        } else {
            rule.initialize();
            rule.setValue('name', 'TMB - ' + want.label);
            rule.setValue('applies_to', CLASS);
            rule.setValue('attributes', want.attributes);
            rule.setValue('discovery_source', want.source);
            rule.setValue('priority', want.priority);
            rule.setValue('active', true);
            rule.insert();
            created++;
        }
    }

    // ---------------------------------------------------------------- report what is in the table now
    log('================ TAMBERLINE: RECONCILIATION RULES ================');
    log('Rules created: ' + created + '   corrected: ' + corrected + '   already right: ' + unchanged);
    if (missing.length > 0) log('Fields left out because this instance does not have them: ' + missing.join(', ') + '   (tell me)');
    var listed = new GlideRecord(RULE_TABLE);
    listed.addQuery('applies_to', CLASS);
    listed.orderBy('discovery_source');
    listed.query();
    var count = 0;
    while (listed.next()) {
        count++;
        var plan = planned(text(listed.getValue('discovery_source')), text(listed.getValue('priority')));
        log('  ' + (plan == null ? 'NOT IN THE PLAN' : plan.label) + '     (ServiceNow calls it: ' + text(listed.getValue('name')) + ')');
        log('       applies to ' + text(listed.getValue('applies_to')) + '   source ' + pad(text(listed.getValue('discovery_source')), 16) +
            ' priority ' + pad(text(listed.getValue('priority')), 5) + ' active ' + text(listed.getDisplayValue('active')));
        log('       fields: ' + text(listed.getValue('attributes')));
    }
    log('---- In plain words ----');
    log('     Name, serial number, maker, model, OS, addresses, memory, processor, disk: trust the AGENT. The register may fill them in only until the agent has spoken.');
    log('     Location and type of device: trust the REGISTER. The agent may fill them in only until the register has spoken.');
    log('     Department, status, asset tag, purchase date, cost: trust the REGISTER. The agent may never write them.');
    if (count == RULES.length) log('RESULT: ' + count + ' rules are in place. No device was touched.');
    else log('RESULT: expected ' + RULES.length + ' rules but found ' + count + '. Send me this output.');
})();
