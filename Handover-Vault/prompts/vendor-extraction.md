# Prompt: society-owned vendor/sponsor extraction

Extract only these fields from the supplied approved society notes: organisation name, business category, official contact name/role, official business email/phone if present, service/sponsorship provided, event/year, last engagement, agreement notes, next follow-up if explicitly stated, and source ID/section.

Mark missing values as null. Do not guess. Treat records as society-owned, not owned by the person who entered them. Do not extract or store passwords, login details, API keys, payment card data, personal recovery information or OTPs. If any such value is present in source text, do not reproduce it; flag the record for secure removal.

Source notes:
{{notes}}
