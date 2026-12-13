# Sjakkturnering

Et enkelt turneringssystem for sjakk på jobb. Frontend bygges med HTML, CSS og vanilla JavaScript. API-et bruker Node.js og Express; utvikling lagrer data lokalt, mens produksjon bruker Azure Blob Storage.

## Funksjoner

- Alle-mot-alle-oppsett med fargefordeling og én fullpoengs-bye per spiller ved oddetall.
- Standings: seier 1 poeng, remis 0,5, tap 0. Tiebreak: Buchholz, innbyrdes poeng, Sonneborn-Berger; helt like spillere deler plass.
- Admin oppretter turneringer og spillere, deler ut personlige PIN-koder, genererer oppsett, retter resultater, modererer komplimenter og importerer/eksporterer backup.
- Admin kan merke én eller flere spillere som konger. Tabellen viser et kongesymbol for hver seier mot en merket spiller; symbolene oppdateres når resultater eller merking endres.
- Spillere logger inn med egen PIN og kan melde resultat for egne kamper. Innmeldt resultat blir offisielt umiddelbart; admin kan rette det.
- Offentlige komplimenter viser avsender og mottaker. Anonyme komplimenter lagres uten avsender og viser bare mottaker og tekst. Dashboardets kompliment-feed viser kun anonyme meldinger. Ingen komplimenter inngår i poeng eller standings.
- Dashboard har en lokal toggle for liggende/stående visning. Valget gjelder bare skjermen/nettleseren der det settes.

## Lokal utvikling

Krever Node.js 22 eller nyere.

```powershell
npm.cmd install
$env:ADMIN_CODE = "lokal-admin-kode"
$env:SESSION_SECRET = "sett-en-tilfeldig-hemmelighet-pa-minst-32-tegn"
npm.cmd start
```

Åpne `http://localhost:8080`. Uten `AZURE_STORAGE_CONNECTION_STRING` lagres tilstanden i `.data/tournament-state.json`. Lokal fallback for admin-kode er `admin`; sett alltid egne verdier utenfor lokal utvikling. Nye og tilbakestilte spiller-PIN-koder har fire sifre og vises bare ved opprettelse eller tilbakestilling. Tidligere sekssifrede PIN-koder fungerer inntil de tilbakestilles.

Kjør testene:

```powershell
npm.cmd test
```

## Azure og GitHub Pages

GitHub Pages hoster `public/`; Azure App Service hoster API-et, og Azure Blob Storage lagrer turneringsdata. Terraform-oppsettet ligger i `infra/`. Før `terraform apply`, angi `TF_VAR_resource_group_name`, `TF_VAR_app_service_name`, `TF_VAR_storage_account_name`, `TF_VAR_github_pages_origin`, `TF_VAR_admin_code` og `TF_VAR_session_secret`. App- og lagringsnavn må være globalt unike. `location` kan endres fra standardverdien `norwayeast`; `app_service_location` kan brukes hvis App Service må ligge i en annen region enn ressursgruppen og lagringen. App Service SKU kan settes til `F1` for gratisnivå med begrensninger.

Terraform-tilstanden inneholder Azure-tilkoblingsstreng og app-hemmeligheter. Oppbevar state på et tilgangsbegrenset, kryptert sted; ikke legg den i Git. Opprett en separat Storage-konto og en privat container for state før initialisering, og gi Terraform-brukeren rollen `Storage Blob Data Contributor` på kontoen. Initialiser backend med Entra-autentisering:

```powershell
terraform -chdir=infra init -backend-config="resource_group_name=<state-resource-group>" -backend-config="storage_account_name=<state-storage-account>" -backend-config="container_name=<state-container>" -backend-config="key=sjakk-turnering.tfstate" -backend-config="use_azuread_auth=true"
```

Sett `ARM_SUBSCRIPTION_ID` til abonnementets ID. Hvis ressursgruppen allerede finnes, importer den med `terraform -chdir=infra import azurerm_resource_group.app <resource-group-id>` før `terraform apply`. Importen trenger de samme `TF_VAR_`-verdiene som apply. Terraform lar ressursgruppens tagger være uendret. State-kontoen opprettes utenfor Terraform-oppsettet og må ikke slettes sammen med appressursene uten en sikkerhetskopi av state. Blob-versjonering er aktivert for turneringsdata.

Aktiver GitHub Pages med GitHub Actions og konfigurer:

- Repository variable `API_BASE_URL`: Azure API-origin, for eksempel `https://<app-name>.azurewebsites.net`.
- Repository variable `AZURE_WEBAPP_NAME`: App Service-navnet fra Terraform.
- Repository secrets `AZURE_CLIENT_ID`, `AZURE_TENANT_ID` og `AZURE_SUBSCRIPTION_ID`, med federert OIDC-identitet satt opp for GitHub Actions.

OIDC-identitetens subject må samsvare nøyaktig med GitHub-tokenets subject for `main`; GitHub kan inkludere uforanderlige eier- og repository-ID-er i dette.

Deploy-workflowene er separate: `.github/workflows/deploy-pages.yml` og `.github/workflows/deploy-api.yml`. Pages-origin i Terraform må samsvare nøyaktig med domenet som nettleseren bruker, for eksempel `https://<owner>.github.io`. Ingen hemmeligheter legges i Pages-artefakten.

## Sikkerhet og data

Admin-koden og spiller-PIN-er sendes kun over HTTPS i produksjon. PIN-er lagres som scrypt-hasher. API-økter varer i 12 timer; etter utløp logger brukeren inn på nytt. En spillerøkt kan ikke endre arkiverte turneringer. CORS tillater bare konfigurert Pages-origin.

Backup inneholder turneringsdata og PIN-hasher. Behandle eksporterte filer som private og slett dem sikkert når de ikke lenger trengs. Anonyme komplimenter lagres uten avsenderidentitet.
# sjakk-turnering

