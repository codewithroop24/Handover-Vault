# Prompt: role-specific handover checklist

Create a checklist for role `{{role}}` from the supplied previous-event records.

For each item return: task, reason/context, priority (High/Medium/Low), source ID/section, suggested status (Not started), owner role if explicitly stated, and due date only if explicitly stated.

Do not invent task owners or due dates. Merge duplicates. Keep actions concrete and testable. If a past lesson is not an action, put it under “Lessons to remember”. Never include passwords or access tokens.

Previous-event records:
{{records}}
