<!-- Generated from assets/rules.json by tools/governance/ConvertTo-SkillMd.ps1 - edit rules.json, not this file. -->
# Traceability & Testing - examples

## TST-EX-feature - SpecFlow feature skeleton (Profile A)

Source: skill:quality-traceability-testing

```gherkin
Feature: wf-<Name>

Background: Ensure that logic app is enabled
   Given that logic app is enabled
    | ResourceGroupName | LogicAppName | Workflowname | ServiceBusQueueName |
    | <real rg dev>     | <real app>   | wf-<Name>    | sbq-petcenrichscxwhmprc-<entity>-dev |

@<Tag> @CleanTheSystem
Scenario: <T1 happy path>
    Given I have a request to send the file
    """ { ...sample... } """
    And the logic app test manager setup
    When I send the message to the service bus
    And I wait a short period of time for the logic app to complete
    Then the logic app will complete successfully
```
