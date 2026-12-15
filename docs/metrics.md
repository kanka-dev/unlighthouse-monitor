# Messwerte und Agentic Browsing

## Statische Berichte

```js
const { readRun, summarize } = require("./scripts/metrics");
const { pages, avg, min, valid, total, profile } = readRun(dir);
const summary = summarize(pages);
```

`readRun(dir)` liest synchron `ci-result.json` als Array, als Objekt mit `reports` oder als `jsonExpanded` mit `routes`. Bei fehlender, beschädigter, leerer oder unbekannter CI-Datei wirft die Funktion einen Fehler. Für historische Daten und Demos ohne Verzeichnis `reports/` bleiben die CI-Werte nutzbar. Sobald dieses Verzeichnis vorhanden ist, benötigt jede Route einen zuordenbaren Detailbericht `reports/**/lighthouse.html`. Die Funktion liest nur das eingebettete JSON und führt kein JavaScript aus.

Jeder Eintrag in `pages` enthält folgende Felder.

| Feld | Inhalt |
| --- | --- |
| `path` | Seitenpfad einschließlich Query |
| `scores` | `performance`, `accessibility`, `best-practices`, `seo` auf einer Skala von 0 bis 100 |
| `metrics` | `lcp`, `tbt`, `fcp`, `si`, `ttfb` in Millisekunden, `cls` ohne Einheit, `bytes` in Byte |
| `failedAudits` | Eindeutige IDs fehlgeschlagener SEO- und Barrierefreiheitsprüfungen |
| `error` | Fehlercode oder `null` |

Fehlende Messwerte sind `null`. Nullwerte als Zahl bleiben erhalten. TTFB stammt aus dem Abschnitt `timeToFirstByte` der LCP-Aufschlüsselung oder einem expliziten TTFB-Wert. Die reine Serverantwortzeit lässt Verbindungsaufbau und Weiterleitungen außer Acht und bleibt deshalb unberücksichtigt.

`summarize(pages)` verarbeitet bereits normalisierte Seiten und liefert `{ pages, avg, min, valid, total }`. `total` umfasst auch fehlerhafte Seiten. Nur gültige Seiten zählen für `valid`, den ungerundeten Mittelwert `avg` und das Minimum `min` je Kategorie. Gültige Seiten haben alle vier Scores und keinen Fehler. Ein `runtimeError` schließt die Seite auch dann aus, wenn Scores vorliegen. Die Messwerte sind Labordaten.

`profile` enthält Angaben aus dem Detailbericht, darunter `formFactor`, `throttlingMethod`, `cpuSlowdownMultiplier`, `rttMs`, `throughputKbps`, `width`, `height`, `lighthouseVersion` und `chromeVersion`. Bei Unterschieden zwischen gültigen Seiten wird `profile.mixed` auf `true` gesetzt. Ohne gültigen Detailbericht bleibt das Profil leer.

## Separate Agentic-Messung

```js
const { measure } = require("./scripts/agentic");
const { passed, total, checks, error } = await measure(url, { timeoutMs: 120000 });
```

Der Runner stellt Lighthouse **13.8.0** als Kommando `lighthouse` und einen absoluten Chromium-Pfad in `CHROME_PATH` bereit. Das Ziel muss eine vom Runner freigegebene HTTP- oder HTTPS-URL sein. Der Prozess erhält nur ausgewählte Umgebungsvariablen. Die Browser-Sandbox und die Zertifikatsprüfung bleiben aktiviert.

Die CLI läuft standardmäßig mit `--headless=new`. Die optionale Variable `LIGHTHOUSE_CHROME_FLAGS` akzeptiert durch Leerzeichen getrennte Optionen aus der folgenden Liste.

```text
--headless --headless=new --disable-dev-shm-usage --disable-gpu
--no-first-run --no-default-browser-check --disable-background-networking
```

Bei Überschreitung des Zeitlimits (standardmäßig 120 Sekunden) oder von 32 MiB Ausgabe erhält die CLI ein Abbruchsignal. Nach zwei weiteren Sekunden wird der CLI-Prozess bei Bedarf beendet.

`checks` enthält pro Prüfung `{ id, status }`. Nur `passed` und `failed` zählen für das Verhältnis `passed / total`. `notApplicable`, `manual`, `informative`, `missing` und `error` werden getrennt ausgewiesen. Bei `total === 0` gibt es kein Verhältnis. Für eine einzelne numerische Prüfung gilt die Lighthouse-Bestehensgrenze von 0,9. Die Kategorie selbst erhält keinen Punktwert. Bei technischen Fehlern ist `error` gesetzt. `INCOMPLETE_CHECKS` kennzeichnet unvollständige Messungen, bei denen die vorhandenen Einzelergebnisse erhalten bleiben. Historische Läufe ohne Messung haben keinen Agentic-Wert.

## Lokale Tests

```sh
node --test tests/metrics.test.js tests/agentic.test.js
```

Die Tests verwenden synthetische Berichte und benötigen weder Browser noch Netzwerkzugriff.
