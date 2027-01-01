# Unlighthouse Monitor

Der Monitor prüft mehrere Websites nach Zeitplan oder auf Abruf. Er speichert statische Unlighthouse-Berichte, vergleicht Seiten mit der Vorwoche und erzeugt eine Übersicht, Detailseiten und druckbare Websiteberichte. Für jeden Lauf gibt es eine eigene Adresse. Der Zeitplan ist standardmäßig montags um 03:00 Uhr in der konfigurierten Zeitzone.

## Installation

Voraussetzungen sind ein Linux-amd64-Host mit Docker Compose, funktionierenden unprivilegierten User-Namespaces und freiem Speicher für Chromium und die Berichte. Die Browser laufen als UID 1000 mit der Chromium-Sandbox und dem mitgelieferten Seccomp-Profil. Bei einem Startfehler die Hostrichtlinien prüfen. Für einen lokalen Test auf einem neuen System unter UID 1000 gelten folgende Schritte.

```sh
git clone https://github.com/kanka-dev/unlighthouse-monitor.git
cd unlighthouse-monitor
cp .env.example .env
cp sites.example.yml sites.yml
cp docker-compose.override.example.yml docker-compose.override.yml
mkdir -p reports
# Websites, Schwellen, Zeitzone und öffentliche Adresse anpassen
docker compose config --quiet
docker compose build --pull unlighthouse-runner
docker compose up -d --no-build --pull missing
docker compose ps
```

Das direkte Beispiel bindet ausschließlich an 127.0.0.1:8080. Der Aufruf erfolgt über [localhost](http://localhost:8080). Hinter einem Reverse Proxy das [Traefik-Beispiel](docker-compose.traefik.example.yml) anpassen und die gesamte Oberfläche einschließlich API und aller Berichte schützen. Die Freigabe für Scanstarts erfolgt über `RUN_USERS`, eine kommaseparierte Liste exakter Authentik-Benutzernamen. Für diesen Betrieb `REQUIRE_AUTHENTIK=1` setzen. Der Proxy muss fremde Identitätsheader entfernen und den geprüften Benutzernamen setzen. Nur vertrauenswürdige Systeme dürfen den internen Webdienst direkt erreichen. `PUBLIC_URL` muss dem tatsächlichen Browser-Ursprung entsprechen. Die Anwendung läuft unter dem Wurzelpfad.

## Bedienung

```sh
# Warteschlange und Ergebnisstatus
docker compose exec unlighthouse-api wget -qO- http://127.0.0.1:3000/api/status
# Regulärer Lauf oder einzelne Website nach Slug
docker compose exec unlighthouse-runner node scripts/run-all.js
docker compose exec unlighthouse-runner node scripts/run-all.js --site example-com --device desktop
# Bestehende Historie importieren und Übersicht neu aufbauen
docker compose exec unlighthouse-runner node scripts/build-index.js
# Nur eine Vorschau der letzten Ergebnisse erzeugen
docker compose exec unlighthouse-runner node scripts/notify.js --dry-run
# Kandidaten zur Aufbewahrungsprüfung ermitteln
docker compose exec unlighthouse-runner node scripts/history.js
```

Läufe von API und Zeitplan teilen sich einen Auftragsplatz. Ein belegter Platz meldet HTTP 409 bzw. Exit 2. Ein technischer Fehler führt zu Exit 1. Ein erfolgreich abgeschlossener CLI-Auftrag liefert Exit 0. Ein unterschrittenes Qualitätsziel erscheint in der Auswertung. Die optionale Mattermost-Nachricht enthält nur Websites des konkreten Auftrags. Ohne Webhook entfällt der Versand. `DRY_RUN=1` simuliert die Benachrichtigung. Es verhindert keinen Scan.

### Websites und Profile

Die [Beispielkonfiguration](sites.example.yml) zeigt Vererbung und Schwellen. Namen müssen nach der Umwandlung in Kleinbuchstaben und Bindestriche eindeutig sein. Als Ziele öffentliche HTTP- und HTTPS-Domains ohne Zugangsdaten verwenden. Der Netzwerkbetreiber muss ausgehende Zugriffe auf interne Dienste und Metadatendienste begrenzen. Das getrennte Scanner-Netz verhindert keine Zugriffe über die Hostrouten.

| Option unter `options` | Wirkung |
|---|---|
| `mobile` oder `desktop` | Genau ein Geräteprofil. Eine explizite Geräteauswahl überschreibt das geerbte Gegenprofil. |
| `enableI18nPages`, `disableDynamicSampling` | Sprachvarianten berücksichtigen bzw. dynamische Stichproben deaktivieren. |
| `samples` | Eine bis neun Messungen pro Route. |
| `throttle: false` | Netzwerkprofil der Umgebung verwenden. |
| `timeoutMinutes` | Zeitbudget pro Website in Minuten, 1 bis 180. |
| `agentic`, `agenticPaths` | Zusätzliche mobile Agentic-Prüfung der Startseite oder von bis zu fünf relativen Pfaden wie `["/", "/contact/"]`. |
| `crux: false` | Die optionale Felddatenabfrage für diese Website überspringen. |

Mobile Läufe verwenden standardmäßig einen Worker. Die Grenzen stehen in [.env.example](.env.example). `SCAN_CPUS` begrenzt den Container. `SCAN_CPU_FACTOR` steuert den simulierten CPU-Faktor. Die reale Last des Hosts beeinflusst weiterhin die Ergebnisse. Die optionale CrUX-Integration benötigt einen passenden Google-API-Schlüssel in `CRUX_API_KEY` und fragt das 75. Perzentil für die jeweilige Origin und Geräteklasse ab. Ohne ausreichende Felddaten bleibt der Bereich leer.

### Bestehende Installation aktualisieren

1. Den Leerlauf der bisherigen Installation prüfen und den alten Stand mit Konfiguration, Images, Sites und Berichten sichern. Während des Wechsels keine Aufträge starten.
2. Die UID 1000 muss Sites und Zeitplan lesen sowie in das Berichtsverzeichnis und seine direkten Site-Ordner schreiben können. Den Eigentümer historischer Messdateien beibehalten. Alte Bind-Mounts für Skripte und anonyme Abhängigkeitsvolumes aus Overrides entfernen. Das gemeinsame Volume `job-state` oder denselben geschützten Bind-Mount für beide Dienste einrichten.
3. Image neu bauen, Compose einschließlich Overrides prüfen, alle drei Dienste gemeinsam aktualisieren und den Index über `build-index.js` erzeugen. Beim Erstimport werden die HTML-Berichte einmal gelesen. Den Status und die Berechtigungen über den realen Proxy prüfen.
4. Vor einem Rückweg die Warteschlange leeren, neuen Zustand sichern, bisherigen Image- und Konfigurationsstand gemeinsam wiederherstellen und den vorherigen Index verwenden. Neu hinzugekommene Berichte erhalten.

### Daten und Überwachung

- `/reports` enthält die Websiteberichte. Ein gültiger Lauf erhält einen eigenen Zeitstempel und eine ID. `latest` steht für das bevorzugte Geräteprofil, `latest-mobile` und `latest-desktop` für das jeweilige Gerät. Fehlerhafte Versuche erscheinen separat. Fehlgeschlagene Seiten gehen nicht in die Mittelwerte ein.
- `/state` enthält Aufträge, Status, Versuche und kompakte Historien. Beide Pfade einschließlich der Symlinks sichern. Das beim Schedulerstart belegte `worker.lock` ist normal. `job.json` kennzeichnet einen anstehenden oder aktiven Auftrag. Nach einem Abbruch vor dem Entfernen dieser Datei behält der Scheduler das bereits gespeicherte Endergebnis für denselben Auftrag. Bei einem laufenden Auftrag meldet er weiterhin `INTERRUPTED`. Eine beschädigte Auftragsdatei sperrt die Verarbeitung. In diesem Fall zuerst den Zustand einschließlich Quittungen sichern und mit den vorhandenen Berichten abgleichen. Keinen Auftrag blind löschen oder wiederholen.
- Das regelmäßige Inventar in `/state/retention.json` nennt ältere Berichte nach `RETENTION_DAYS`. Es schützt den letzten Bericht je Profil und die Ziele der aktuellen Links. Das Inventar allein löscht keine Berichte. Vor einer Bereinigung Sicherung und Wiederherstellung prüfen.
- `/reports/.monitor.json` enthält alle 15 Sekunden erneuerte Betriebszahlen für lokale Überwachung, etwa durch Zabbix. nginx blockiert die Datei. Zeitwerte sind Unix-Sekunden, Größen sind Bytes. `lastSuccess=0` bedeutet fehlenden Erfolgsnachweis des neuen Schedulers.
- Rohberichte und Bildschirmfotos können sensible Daten enthalten. Kundenberichte sind eigenständige Dokumente. Eine Weitergabe erfordert eine eigene Prüfung.

## Weitere Dokumentation

[Dashboard und Wochenvergleich](docs/dashboard.md) · [Messdaten und Agentic Browsing](docs/metrics.md) · [Abhängigkeiten, Tests und Updates](docs/dependencies.md)

Der Monitor verwendet [Unlighthouse](https://unlighthouse.dev/) und [Lighthouse](https://github.com/GoogleChrome/lighthouse). Das Chromium-Profil basiert auf [Moby profiles](https://github.com/moby/profiles/tree/8c7b0d245fcc96dcb12ded02e1c2a976933cda90) und erlaubt zusätzlich `clone`, `unshare` und `chroot` im Runner ohne Linux-Capabilities. Es gilt die [Apache-Lizenz](LICENSE.moby). Der übrige Projektcode steht unter der [MIT-Lizenz](LICENSE).
