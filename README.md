# Two data sources that disagree: reconciliation rules in the ServiceNow CMDB

A CMDB of 930 devices, loaded from an asset register, receives a second source: an endpoint agent's report on 631 machines. The two sources disagree on 490 values. This project uses the reconciliation rules of the Identification and Reconciliation Engine (IRE) to decide, field by field, which source is trusted, and then proves the decision holds.

This is the third project in a series built around a fictional retailer, Tamberline Retail Group. The asset register was loaded in the second project, in my `servicenow-ire-import` repository.

## The problem

Two sources describe the same laptop, `tmb-lt-10312`:

| | The asset register says | The endpoint agent says |
|---|---|---|
| Operating system | Windows 10 Pro 22H2 | Windows 11 Pro 24H2 |
| Location | Store - Manchester | Bristol store |

Both are right, about different things. The machine knows which operating system is installed on it; the register was typed in long ago. The register knows which store the laptop belongs to; the agent only knows where it was connected on the day it reported.

With no rules, the source loaded last wins every field. Load the agent and the laptop moves to Bristol. Load the register again and the operating system goes back to Windows 10. Each load fixes one value and breaks another.

## The result

| Measure | Before | After |
|---|---|---|
| Operating system versions that differ from what the machine reports | 261 | 0 |
| IP addresses that differ or are missing | 253 | 0 |
| MAC addresses that differ or are missing | 37 | 0 |
| Reported devices with no serial number in the CMDB | 38 | 0 |
| Devices renamed since the register was written | 6 | 0 |
| Computers with memory, processor and disk recorded | 0 | 631 |
| Devices the agent reports that were not in the CMDB | 20 | 0 |
| Devices in the CMDB | 930 | 950 |
| **Locations where the agent disagreed with the register** | 41 | **41, all still the register's** |

The last line is the point of the project. The agent was loaded last, it reported a different location for 41 devices, and the register's location still stands on every one.

## How it works

```mermaid
flowchart LR
    R[Asset register<br/>930 devices] --> E
    A[Endpoint agent<br/>640 rows] --> S[Staging table] --> E[Identification engine<br/>which device is this?]
    E --> Q[Reconciliation rules<br/>may this source write this field?]
    Q --> C[CMDB<br/>950 devices]
    Q --> L[History<br/>which source wrote each field last]
```

1. **Stage.** The agent's file is loaded into its own import set table. Nothing in the CMDB changes.
2. **Compare.** A read-only script lines up the two sources and counts every disagreement. These are the "before" numbers.
3. **Show the problem.** A made-up laptop is written by each source in turn, with no rules, to show that the last writer wins.
4. **Write the rules.** Four reconciliation definitions say who is trusted for which fields.
5. **Test the rules.** Six situations are tried on made-up devices before any real device is touched.
6. **Load.** Every row goes through `sn_cmdb.IdentificationEngine.createOrUpdateCI` under the agent's data source name. The rules decide what is accepted.
7. **Verify.** A read-only script repeats the comparison.
8. **Prove.** The register is sent again on top, to show it can no longer undo the agent's values.

## Who is trusted for what

| Kind of fact | Fields | First in line | Second in line |
|---|---|---|---|
| Technical: what the machine knows about itself | Name, serial number, maker, model, operating system and version, IP address, MAC address, memory, processor, disk | Endpoint agent | Asset register |
| Business: what only people know | Location, department, status, asset tag, purchase date, cost, type of device | Asset register | Endpoint agent, for location and type of device only |

Each row is two records in `cmdb_reconciliation_definition`, one per source, on the Computer class. A lower priority number means more trusted.

The second in line is a stand-in. It may supply a value only while the first source has never spoken. Two cases need that:

- A handheld scanner has no agent. Without a stand-in, nobody could ever correct its IP address.
- A laptop that only the agent knows has no row in the register. The agent's site is the only location anyone has, until the register says otherwise.

## Testing the rules before trusting them

With no rules, a made-up laptop was written by the register, then the agent, then the register again. Each load overwrote the one before, on every field.

With the rules in place, six situations were tried on made-up devices. All 22 predictions held.

| Situation | What happened |
|---|---|
| The agent reports a newer operating system and a different place | The operating system, IP address and memory became the agent's. Location and asset tag stayed the register's. |
| The register is loaded again with its old values and a new location | The old operating system and IP address were refused. The new location was accepted. |
| The agent reports a device that had no serial number | It matched the existing device and filled the serial number in. |
| The agent reports a device under a new name, with the same serial number | The name changed, and the register could not change it back. |
| The register updates a device the agent never reports | The update was accepted. |
| The agent reports a device nobody knew | It was created with the agent's location. The register corrected the location later, and after that the agent could not change it. |

## What the test found: a rule only protects a value the engine remembers

The same test answered a question the documentation did not answer for me. The 930 devices were loaded before any rule existed. Would their locations be protected from the agent?

They were not.

| Device | Location after the agent reported a different one |
|---|---|
| Loaded before the rules, never sent again | The agent's. **Not protected.** |
| Loaded before the rules, then sent again unchanged by the register | The register's. Protected. |

The engine keeps a history of which source last wrote each field (`cmdb_datasource_last_update`). It only starts keeping it once rules exist. For a device loaded earlier there is no history, so when the agent, second in line for location, reports a value, the engine finds no record that the register ever spoke and lets the agent write.

Had I created the rules and loaded the agent's file straight away, 41 laptops would have moved to the wrong store with the rules in place the whole time.

The fix was to have the register speak again first: for each of the 768 computers and servers, the location and type already in the CMDB were sent back through the engine under the register's name. These were the values already there, so the engine answered "no change" for all 768, but it now recorded the register as the writer of every location. The load script refuses to run while any computer has a location without that record.

One more finding from the same test: a source with no rule at all for a field is always refused. That is why the agent needed to be second in line for the type of device, or the 20 devices only it knows would have had no type.

## The load

The load script sends everything the agent reports, including the location. It does not leave fields out to be careful. The protection is in the platform's rules, not in my script, so it also holds for any other integration that writes under the same data source name.

| Outcome | Rows |
|---|---|
| Rows in the agent's file | 640 |
| Created a new device | 20 |
| Matched a device already in the CMDB | 620 |
| Errors | 0 |

The 640 rows describe 631 machines; nine are registered twice, and the oldest report is loaded first so the newest has the last word. Every row has its outcome written back on it, including a note on each of the rows where the agent's location was refused.

The engine reported what it matched each of the 620 rows on:

| Matched on | Rows | What it tells you |
|---|---|---|
| Name, serial number and MAC address | 539 | Both sources agree on who the device is. |
| Name and MAC address | 38 | The CMDB had no serial number for these. The agent filled it in. |
| Name and serial number | 37 | The MAC address was missing or different. |
| Serial number and MAC address | 6 | The name was different: these are the renamed devices. |

The engine refused the agent's location on exactly 41 devices, the ones where it differed from the register's.

## The proof: sending the register again

The risk described at the top was that loading the register again would put its old values back. So I did it. For each of the 930 devices in the register, the same values the original load sent were sent again under the register's name.

| | |
|---|---|
| Old values the register still holds that differ from the CMDB | 448 |
| of which operating system versions | 261 |
| of which IP addresses | 151 |
| of which models | 18 |
| of which MAC addresses | 12 |
| of which device names | 6 |
| **Old values the engine accepted** | **0** |
| New devices created | 0 |

Before sending, the script checks that every one of those differences is on a field the agent wrote last. After sending each device it reads the device back and compares 21 fields with what was there before, and it stops at the first change. None of the 930 devices changed.

The engine's own replies agree. For each device it lists the fields it refused to write, and those lists add up to the same numbers: 261 operating system versions, 151 IP addresses, 18 models, 12 MAC addresses and 6 names.

One thing did change: the **Discovery source** label on 611 devices. That field on a device records which source spoke last, not which source owns each value. Ownership is kept field by field in the history table, and that is what the rules read.

## What reconciliation exposed

Putting two sources side by side shows things neither shows alone. Reconciliation does not fix these. It makes them visible so that someone can decide what is true.

- **4 devices are recorded as "in stock" and still report every day.** One of them is `tmb-web-p01`, the production web server.
- **5 devices are recorded as retired and still report.**
- **20 machines are in use and were never in the register.** They now exist in the CMDB with a location and a type, and no department or owner.
- **38 devices the register says are in use have never reported.** Either the agent is missing or the device is.
- **50 machines are still on Windows 10.**
- **6 computers still have no serial number** (down from 44). The agent has not reported on them.

## Screenshots

**Before: where the two sources disagree**

![Comparison of the two sources before the load](screenshots/01-before-compare.png)

**No rules: the last writer wins**

![Test with no rules](screenshots/02-without-rules.png)

**The four rules**

![Reconciliation definitions](screenshots/03-rules-list.png)

**Testing the rules on made-up devices** (the first part of the output)

![Test with rules](screenshots/04-with-rules.png)

**The register speaks again**

![The register re-sends its values](screenshots/05-register-speaks-again.png)

**The load**

![Agent load result](screenshots/06-agent-load.png)

**One laptop after the load: new operating system, same location**

![The example laptop after the load](screenshots/07-one-laptop.png)

**After: the check**

![Verification after the load](screenshots/08-after-check.png)

**The proof: the register is sent again**

![The register sent again on top](screenshots/09-register-sent-again.png)

## Files

| File | What it does | Changes data? |
|---|---|---|
| `data/endpoint_scan.csv` | The endpoint agent's export: 640 rows, 631 machines. All data is invented. | |
| `scripts/01_instance_check.js` | Prints the reconciliation tables, settings and fields on the instance | No |
| `scripts/02_compare_sources.js` | Counts where the agent's file and the CMDB disagree | No |
| `scripts/03_test_without_rules.js` | Shows last-writer-wins on a made-up laptop | Made-up devices only |
| `scripts/04_create_rules.js` | Creates or corrects the four reconciliation rules | Rules only |
| `scripts/05_test_with_rules.js` | Tests six situations on made-up devices, then removes them | Made-up devices only |
| `scripts/06_register_speaks_again.js` | Sends the register's location and type again so the engine records who wrote them | History only |
| `scripts/07_load_agent.js` | Loads the agent's rows through the engine | Yes |
| `scripts/08_verify_reconciliation.js` | Compares the CMDB with the agent's file and the known answer | No |
| `scripts/09_register_sent_again.js` | Sends the register again and counts what changed | Expected to change nothing |

The scripts run in **Scripts - Background** on a Personal Developer Instance and build on the CMDB from the second project. The loads can be run more than once: finished rows are skipped.

## What I learned

- Without reconciliation rules, "who wins" is decided by load order. That is an accident, not a decision.
- A reconciliation rule protects only what the engine has a record of. Data loaded before the rules needs its trusted source to speak again.
- Test on devices you can afford to lose. The gap above was found on six made-up laptops, not on 41 real ones.
- Put the protection in the platform. A load script that politely skips a field protects nothing the next integration writes.
- Prove the result by trying to break it. Sending the old data again is a better test than reading the rules.
- The Discovery source field on a device is not a statement of ownership. It shows who spoke last.
- Two sources never cover the same devices. The agent knew 631 machines, the register 930, and each knew some the other did not.

## Next

Project 4 takes the findings above, together with the gaps left from the earlier projects, and turns them into CMDB health measures and a governance process: who decides when two sources disagree about whether a server is in use.
