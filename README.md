# ZS-Schlaf-Q

Babyphone als Web-App: Ein Gerät (z. B. iPad) liegt als **Baby-Station** neben dem Kind und hört zu.
Ein zweites Gerät (z. B. iPhone) ist die **Eltern-Station**: Sobald das Baby schreit, erscheint
**„Baby ist wach!“** mit Ton und/oder Vibration.

Die Geräte verbinden sich direkt im WLAN, ohne Server und ohne Cloud. Gekoppelt wird über zwei QR-Codes.
Es werden keine Aufnahmen gespeichert.

> ⚠️ Ersetzt keine Aufsicht und kein zertifiziertes Babyphone.

## So geht's

1. **Baby-Station** (iPad): Seite öffnen → „Baby-Station“ → Ladekabel anschließen → „Starten“ → Mikrofon erlauben.
2. **Eltern-Station** (Handy): Seite öffnen → „Eltern-Station“ → „Starten“.
3. Baby-Station: **„Eltern-Gerät koppeln“** → QR-Code erscheint.
4. Eltern-Station: **„Baby-Station koppeln“** → QR-Code der Baby-Station scannen → Antwort-Code erscheint.
5. Baby-Station: **„Weiter: Antwort scannen“** → Antwort-Code vom Handy scannen → verbunden.

Ohne Kamera (z. B. am PC) lassen sich die Codes als Text kopieren und einfügen.

## Funktionen

- Schreierkennung: Lautstärke + KI (YAMNet, läuft offline im Browser), alternativ nur Lautstärke
- Einmessen des Grundgeräuschs, Empfindlichkeit, „Kurzes Quengeln ignorieren“, Startverzögerung
- Alarm: Klingeln, Vibrieren oder beides; Alarmtöne Klassisch, Glocke, Muh 🐄; Stufenalarm (erst leise, dann laut)
- „Ich kümmere mich“ mit Ruhezeit, die Meldung geht an alle Eltern-Geräte
- Alarm bei Verbindungsabbruch, Akku-Anzeige der Baby-Station (wo der Browser es erlaubt)
- Live-Pegel, Reinhören, Video, Gegensprechen
- Einschlafgeräusch (weißes, rosa, braunes Rauschen) mit Timer, auch vom Handy aus schaltbar
- Bildschirm schwarz oder warmes Nachtlicht
- Mehrere Eltern-Geräte und mehrere Baby-Stationen
- Schlafprotokoll mit Wochenübersicht, Nachtmodus

## Grenzen der Browser-Version (Testphase)

- **iPhone/Safari kann nicht vibrieren.** Es wird stattdessen geklingelt.
- Die Eltern-Station sollte in der Testphase **geöffnet bleiben, mit Bildschirm an**. Bei gesperrtem
  iPhone kann Safari die Seite anhalten. Das löst erst die spätere echte App (Capacitor).
- Nach einem Neuladen der Seite muss neu gekoppelt werden.
- Der Akkustand des iPads ist im Browser nicht lesbar.

## Technik

Reines HTML/CSS/JavaScript ohne Build-Schritt. WebRTC für die Verbindung, Web Audio für Erkennung und Töne.
Bibliotheken liegen in `vendor/`: [qrcode-generator](https://github.com/kazuhikoarase/qrcode-generator) (MIT),
[jsQR](https://github.com/cozmo/jsQR) (Apache-2.0), [TensorFlow.js](https://github.com/tensorflow/tfjs) (Apache-2.0).
Das Modell [YAMNet](https://www.kaggle.com/models/google/yamnet) (Apache-2.0) liegt in `models/yamnet/`.

Bei jeder Änderung `VERSION` in `sw.js` und `APP_VERSION` in `js/app.js` erhöhen.
