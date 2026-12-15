# Unlighthouse-Dashboard

Mit `node scripts/build-index.js` wird die Übersicht in `REPORTS_DIR` erzeugt. Ohne Angabe gilt `/reports`. Der Import von `scripts/build-index.js` führt keinen Build aus. Die exportierte Funktion `main()` liest synchron `getDashboard()` aus `scripts/history.js`. Die Historie liefert die Läufe je Website in absteigender zeitlicher Reihenfolge.

## Ansicht wählen

* `index.html` zeigt den letzten Versuch je Website und den letzten auswertbaren Lauf je Gerät. Ein fehlgeschlagener Versuch kann jünger sein als der angezeigte Bericht. Bei zwei Geräteprofilen erscheint die Website zweimal. „Website messen“ startet den Auftrag für die ganze Website. Unter „Messprofil“ lässt sich das Profil für den nächsten Auftrag wählen. Das Gerätefilter ändert nur die Ansicht. „Alle Websites messen“ gilt auch für ausgeblendete Einträge.
* `detail-<slug>-<gerät>.html` enthält die Historie dieser Website für `mobile` oder `desktop`. Die Auswahl stellt zwei Läufe gegenüber. Die Nummer unterscheidet Wiederholungen und gilt innerhalb der angezeigten Historie. Die Originalberichte sind über die Lauf-IDs erreichbar. Die Seitenliste lässt sich nach Pfad, Auffälligkeiten und Messgröße eingrenzen. Bei Scores stehen niedrige Werte zuerst, bei Laborwerten hohe. Seiten ohne Messwert stehen am Ende.
* `bericht-<slug>-<gerät>.html` zeigt den jüngsten auswertbaren Lauf dieses Geräts mit Vorwochenvergleich und den bis zu fünf häufigsten fehlgeschlagenen Prüfungen. Die Schaltfläche am Ende öffnet den Druckdialog. Für einen PDF-Export bei Bedarf die Kopf- und Fußzeilen des Browsers ausschalten. Der Bericht enthält keine eingebettete Gesamthistorie, keine Auftragssteuerung und keine Angaben zu anderen Websites.

Die Dateien enthalten alle zur Darstellung erforderlichen Inhalte. Externe Websites werden erst beim Öffnen der entsprechenden Links aufgerufen. Nur die Übersicht fragt im Serverbetrieb die lokale API ab. Für die interaktive Detailansicht ist JavaScript erforderlich. Die Übersicht und der Kundenbericht sind auch ohne JavaScript lesbar.

Die Übersicht nennt pro Gerät P75 für LCP, CLS, TBT und Datenvolumen sowie die Ergebnisse der einzelnen Agentic-Messungen. Die gemeinsamen Auffälligkeiten beziehen sich unabhängig vom Filter auf den letzten gültigen Lauf jeder Website pro Gerät. Sie zeigen bis zu fünf Prüfungen mit Fehlern auf mehr als einer Website. In Mattermost beziehen sich die drei häufigsten fehlgeschlagenen Prüfungen ausschließlich auf den versandten Lauf. Ungültige Seiten zählen jeweils nicht mit.

## Werte einordnen

Die Zeiten beziehen sich auf UTC. Als Vorwoche gilt die vorherige Kalenderwoche ab Montag 00 Uhr. Maßgeblich ist der jüngste auswertbare Lauf desselben Geräts in dieser Woche. Ohne passenden Lauf bleibt der Vergleich leer. Die Linien zeigen standardmäßig bis zu zwölf Läufe in chronologischer Reihenfolge mit gleichem Abstand. Die Detailansicht bietet zusätzlich 30, 90 und 365 Tage bis zur ausgewählten Messung mit zeitlich proportionalen Abständen. Erst ab zwei Messungen lässt sich eine Linie zeichnen.

* **Abdeckung** gibt die Zahl gültiger Seiten im Verhältnis zu allen erfassten Seiten an. Seiten mit Messfehlern bleiben in der Detailansicht sichtbar und zählen weder in die Mittelwerte noch in den Vergleich. Ohne gültige Seite gibt es keinen neuen auswertbaren Lauf.
* **Ø und Minimum** berücksichtigen alle gültigen Seiten des ausgewählten Laufs. Die Farben folgen den Lighthouse-Bereichen. „Unter Ziel“ zählt jede URL mit einem ungerundeten Score unter ihrem konfigurierten Ziel. Ein Ziel von null bleibt erhalten. Für fehlende Ziele verwendet die Ansicht 80 Punkte. Die Anzeige rundet auf eine Nachkommastelle.
* **Δ** bezieht sich auf identische Pfade einschließlich Query mit gültigen Werten in beiden Läufen. Wenn sich die Seitenmenge verändert, kann die Differenz von der Differenz der angezeigten Gesamtmittel abweichen. Bei Scores bedeutet ein positives Δ eine Verbesserung. Bei Laborwerten ist ein negatives Δ günstiger. Änderungen am Messprofil können die Vergleichbarkeit einschränken.
* **P75** verwendet nach aufsteigender Sortierung Rang `ceil(0,75 × n)`. Die Differenz der beiden P75-Werte wird je Messgröße auf derselben URL-Menge berechnet. Zeiten stehen in Millisekunden, Datenvolumen in dezimalen kB und CLS ohne Einheit. CrUX-Felddaten werden separat ausgewiesen. Für fehlende Messwerte erscheint ein Strich.
* **Fehlgeschlagene Prüfungen** werden nach ID und Anzahl betroffener URLs gruppiert. „Neu“ bedeutet, dass die Prüfung im Vergleichslauf für denselben Pfad nicht als fehlgeschlagen erfasst war. Ohne zuordenbare Vergleichsseite bleibt der Befund ohne Vergleich. Historische Berichte können unvollständige Prüfdaten enthalten.
* **Agentic Browsing** zeigt bestandene und anwendbare Prüfungen. Fehlende, fehlerhafte und nicht anwendbare Prüfungen sind separat erkennbar. Es gibt keine Punktzahl für historische Läufe ohne Messung.

## Betrieb und lokale Prüfung

Der Build ersetzt die Dokumente einzeln per Umbenennung und schreibt die Übersicht zuletzt. Er entfernt keine früher erzeugten Dokumente. Bei Stilllegung einer Website oder eines Profils auch frühere Detail- und Berichtsdateien in der Aufbewahrungsplanung berücksichtigen. Der Webserver muss Übersicht, Berichte und API schützen. Ein einzelner Berichtslink begrenzt keine serverseitigen Zugriffsrechte.

Die Übersicht liest `GET ./api/status`. Für Starts verwendet sie `POST ./api/run` oder `POST ./api/run/<slug>` mit `X-Unlighthouse-Request: dashboard`. Ein Konflikt mit HTTP 409 startet die Statusabfrage für den laufenden Auftrag. Im lokalen Dateimodus sind Starts deaktiviert.

`node --test tests/dashboard.test.js` prüft den Generator mit einer synthetischen Historie in einem temporären Verzeichnis. Die Tests simulieren Browserereignisse und API-Antworten. Sie benötigen weder einen Scan noch Netzwerkzugriff.
