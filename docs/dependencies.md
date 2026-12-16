# Scanner und Abhängigkeiten

## Laufzeit im Image

Das Image verwendet Node.js 26 LTS und ist für Linux auf amd64 ausgelegt. Runner und API laufen als UID/GID `1000:1000`. Der Programmcode gehört root. Bei schreibgeschütztem Root-Dateisystem benötigt der Runner ein beschreibbares `/tmp` und Schreibzugriff auf `/reports`. Beide Dienste teilen `/state`. Die API erhält keinen Zugriff auf das Berichtsverzeichnis. Für eingebundene Verzeichnisse gelten die Rechte des Hosts. Die Dateien `/app/sites.yml` und gegebenenfalls `/app/crontab` müssen für UID 1000 lesbar sein.

| Bestandteil | Pfad und Auflösung |
| --- | --- |
| Scanner | `scanner/package*.json` wird unter `/app` installiert. `/app/node_modules/.bin` steht am Anfang von `PATH`. Die Befehle `unlighthouse-ci` und `lighthouse` funktionieren auch aus einem Berichtsordner. |
| Eigene Skripte | `/app/scripts/node_modules` enthält die Pakete aus `scripts/package-lock.json`. Node findet die Scanner-Pakete über das Elternverzeichnis. |
| Lighthouse | Aus `/app/scripts` funktionieren `require("lighthouse/core")` und `await import("lighthouse/core/index.js")`. Beide verwenden `/app/node_modules/lighthouse/core/index.js`. |
| Chromium | `CHROME_PATH` und `PUPPETEER_EXECUTABLE_PATH` zeigen auf `/usr/bin/chromium-browser`. Das temporäre Home-Verzeichnis ist `/tmp`. |
| Zeitplan | `/usr/local/bin/supercronic` liest `/app/crontab`. Beim Build prüft `supercronic -test` die mitgelieferte Datei. Ein abweichender Mount ist separat zu prüfen. |

Unlighthouse Core 0.20.0 bindet Puppeteer Core 25.18.1. Ein auf diese Version von Unlighthouse begrenzter npm-Override lässt den Scanner dieselbe Puppeteer-Core-Version wie den Cluster laden. Die gemeinsame Version ist derzeit 26.2.0. Das weicht von der Herstellerbindung ab. Die [Chrome-Referenz von Puppeteer](https://pptr.dev/supported-browsers) kann vom System-Chromium in Alpine abweichen. Deshalb prüft die CI zusätzlich zur Modulauflösung zwei lokale Seiten pro Gerät und Agentic Browsing in einem isolierten Container mit aktiver Sandbox. Beim nächsten Unlighthouse-Update die Bindung erneut prüfen und den Override entfernen, sobald die reguläre Auflösung passt.

Core und die direkte CLI nutzen Lighthouse 13.8.0. Nur `@lhci/utils` bindet zusätzlich Lighthouse 13.6.0 mit einer separaten Version von Puppeteer Core 25 ein. Nach Updates die tatsächlich gemessene Version im Einzelbericht kontrollieren und die Versionsprüfung in `scripts/agentic.js` berücksichtigen.

Die Container-UID allein bestätigt keine funktionierende Chromium-Sandbox. Vor dem Einsatz mit dem vorgesehenen Sicherheitsprofil getrennt prüfen, ob Chromium ohne `--no-sandbox` startet und sowohl der Scanner als auch die Agentic-Prüfung einen gültigen Bericht erzeugen. Ein Fehler beim Anlegen eines Linux-Namensraums erfordert eine Prüfung der Host- und Containerregeln.

## Updates prüfen

Dependabot prüft dienstags beide npm-Verzeichnisse, das Dockerfile, Docker Compose und GitHub Actions. Änderungen werden als Pull Requests geprüft. Die Workflows haben Leserechte und führen weder Merge noch Deployment aus.

Der wöchentliche Workflow [Check Supercronic and Chromium releases](../.github/workflows/supercronic.yml) läuft dienstags um 06:23 UTC und lässt sich manuell starten. Abweichungen oder fehlende Versionsdaten führen zu einem fehlgeschlagenen Lauf. Für Hinweise per E-Mail die GitHub-Benachrichtigungen für Actions prüfen.

- Bei Supercronic das stabile Release und den SHA-256-Wert von `supercronic-linux-amd64` prüfen. Beide Argumente im Dockerfile zusammen ändern.
- Bei Chromium das Image mit `docker build --pull --no-cache -t monitor:test .` neu bauen. Den Paketstand mit `docker run --rm monitor:test apk policy chromium` prüfen. Nach erfolgreichem Test `REVIEWED_CHROMIUM` im Workflow anpassen. Dieser Vergleichswert begrenzt die installierte Version nicht. Alpine-Pakete folgen beim frischen Build dem Paketindex.
- npm-Manifeste und zugehörige Lockdateien gemeinsam pflegen. Beide Bäume mit `npm audit --prefix scanner --omit=dev` und `npm audit --prefix scripts --omit=dev` prüfen. Nach Änderungen an optionalen Peers zusätzlich den installierten Baum im Image prüfen.

## Lokale Prüfung

```sh
npm ci --prefix scripts --ignore-scripts
node --test tests/*.test.js
docker build -t monitor:test .
docker run --rm --network none monitor:test npm ls lighthouse puppeteer-core
docker run --rm --network none -w /app/scripts monitor:test node -p 'require.resolve("lighthouse/core")'
```

Der Build prüft den Zeitplan, beide CLI-Aufrufe, den Chromium-Versionsaufruf und den Import von Lighthouse. Die CI testet zusätzlich beide Geräteprofile auf lokalen Beispielseiten. Die Abnahme echter Messungen erfolgt getrennt.
