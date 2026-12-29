# Ghost Activity · Field Terminal

Eine mobile, installierbare Web-App (PWA) für iPhone und Desktop. Das Projekt kommt ohne Xcode, Swift-Toolchain und Build-Schritt aus. Die Gesichtserkennung nutzt lokal bereitgestellte MediaPipe-Dateien.

## Lokal ansehen

Im Projektordner einen beliebigen statischen Webserver starten und die angezeigte Adresse im Browser öffnen. Zum Beispiel:

```sh
python3 -m http.server 8000
```

Danach `http://localhost:8000` aufrufen. Kamera, Mikrofon und iPhone-Bewegungssensor benötigen im echten Hosting eine sichere HTTPS-Verbindung. `localhost` gilt für lokale Entwicklung ebenfalls als sicherer Ursprung.

## Funktionen

- Leitstand mit Modulen, aktuellem Fall und den letzten Protokolleinträgen.
- Ghost Scanner und Spider Vision mit echter Kameravorschau, zufällig eingeblendeten und ausdrücklich simulierten Erscheinungen, Snapshots und lokalen Ereignisprotokollen.
- Face Scan mit lokaler Gesichtsdetektion, rotem Wärme-Look und freiwilligem Speichern eines ausgewählten Gesichtsausschnitts als Monsterziel.
- EVP Recorder mit echter Mikrofonaufnahme, Live-Wellenform, Wiedergabe und lokal gespeicherten Clips.
- Spirit Box mit erzeugtem Web-Audio-Frequenzrauschen; sie empfängt keine Radiosender.
- Alice Box mit anwählbaren und regelbaren, erzeugten Audiotönen.
- Sound Detector mit echtem relativen Mikrofonpegel in dBFS und grob berechneten Low-, Mid- und High-Frequenzbereichen.
- Manuelle Erfassung eines extern gemessenen Temperaturwerts.
- Ermittlungslog mit Zeitstempeln, Medienbelegen, fortsetzbaren Akten und JSON-Metadatenexport.
- PWA-Manifest und Service Worker für den Offline-Aufruf der Oberfläche nach dem ersten Laden.

## Daten und Messwerte

Kamerabilder, Audio und Untersuchungsmetadaten bleiben lokal in diesem Browser. Sie werden nicht an einen Server übertragen. Gelöschte Browserdaten können auch diese Belege entfernen.

Kameravorschau, Mikrofonpegel, Audiofrequenzbereiche und Bewegung stammen bei erteilter Berechtigung vom Gerät. Die Dezibelanzeige ist dBFS (digitaler Mikrofonpegel), keine kalibrierte Messung des Schalldrucks in dB SPL. Der Aktivitätsindex, zufällige Erscheinungen und EMF-Werte sind Simulationen.

Face Scan fragt vor dem Start nach Zustimmung. Der MediaPipe-Face-Detector verarbeitet Frames auf dem Gerät; Gesichtsbilder werden nur auf Knopfdruck in der lokalen Browser-Datenbank gespeichert. Die App erstellt keine biometrischen Vorlagen und erkennt Personen nicht wieder. Die MediaPipe-Bibliothek und das Modell liegen im öffentlichen App-Repository. Laut MediaPipe Privacy Notice sendet die Bibliothek Nutzungs-/Leistungsmetriken an Google, nicht jedoch die Bildframes. MediaPipe wird unter Apache License 2.0 mitgeliefert; Lizenz und NOTICE liegen unter `assets/mediapipe/`.

Ein iPhone-Webbrowser stellt keinen Umgebungstemperatursensor bereit. Der Scanner kann daher einen von einem externen Thermometer abgelesenen Wert protokollieren. Die rote Wärmebild-Optik hebt erkannte Gesichter als Gestaltungseffekt hervor; sie zeigt keine gemessene Temperatur. Echte Wärmebilder benötigen eine kompatible externe Infrarotkamera. EMF-Messung und Geistererkennung sind nicht verfügbar.

## Bereitstellung

Die App ist über GitHub Pages unter https://benschlieker-oss.github.io/ghost-activity-field-terminal/ veröffentlicht. Das öffentliche Repository ist unter https://github.com/benschlieker-oss/ghost-activity-field-terminal verfügbar. Die Veröffentlichung nutzt GitHub Pages aus einem öffentlichen Repository. Für iPhone-Berechtigungen darf die App nicht direkt per `file://` geöffnet werden. In Safari kann sie über „Zum Home-Bildschirm“ installiert werden.
