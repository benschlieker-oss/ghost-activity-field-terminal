# Ghost Activity · Field Terminal

Eine mobile, installierbare Web-App (PWA) für iPhone und Desktop. Das Projekt ist absichtlich ohne Xcode, Swift-Toolchain, Build-Schritt oder externe JavaScript-Abhängigkeiten aufgebaut.

## Lokal ansehen

Im Projektordner einen beliebigen statischen Webserver starten und die angezeigte Adresse im Browser öffnen. Zum Beispiel:

```sh
python3 -m http.server 8000
```

Danach `http://localhost:8000` aufrufen. Kamera, Mikrofon und iPhone-Bewegungssensor benötigen im echten Hosting eine sichere HTTPS-Verbindung. `localhost` gilt für lokale Entwicklung ebenfalls als sicherer Ursprung.

## Funktionen

- Leitstand mit Modulen, aktuellem Fall und den letzten Protokolleinträgen.
- Ghost Scanner und Spider Vision mit echter Kameravorschau, Aufnahme von Snapshots und grafischen Analyse-Overlays.
- EVP Recorder mit echter Mikrofonaufnahme, Live-Wellenform, Wiedergabe und lokal gespeicherten Clips.
- Spirit Box mit erzeugtem Web-Audio-Frequenzrauschen; sie empfängt keine Radiosender.
- Alice Box mit anwählbaren und regelbaren, erzeugten Audiotönen.
- Sound Detector mit Mikrofonpegel und grob berechneten Low-, Mid- und High-Frequenzbereichen.
- Ermittlungslog mit Zeitstempeln, Medienbelegen, fortsetzbaren Akten und JSON-Metadatenexport.
- PWA-Manifest und Service Worker für den Offline-Aufruf der Oberfläche nach dem ersten Laden.

## Daten und Messwerte

Kamerabilder, Audio und Untersuchungsmetadaten bleiben lokal in diesem Browser. Sie werden nicht an einen Server übertragen. Gelöschte Browserdaten können auch diese Belege entfernen.

Kameravorschau, Mikrofonpegel, Audiofrequenzbereiche und Bewegung stammen bei erteilter Berechtigung vom Gerät. Der Aktivitätsindex und EMF-Werte sind Simulationen. iPhones stellen dieser Web-App keinen EMF- oder Umgebungstemperatursensor bereit. Kamera und Ton werden nicht zur Geistererkennung verwendet.

## Bereitstellung

Die App ist über GitHub Pages unter https://benschlieker-oss.github.io/ghost-activity-field-terminal/ veröffentlicht. Das öffentliche Repository ist unter https://github.com/benschlieker-oss/ghost-activity-field-terminal verfügbar. Die Veröffentlichung nutzt GitHub Pages aus einem öffentlichen Repository. Für iPhone-Berechtigungen darf die App nicht direkt per `file://` geöffnet werden. In Safari kann sie über „Zum Home-Bildschirm“ installiert werden.
