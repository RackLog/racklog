# NFC-Tags für PSA-Kennzeichnung: Recherche

Stand: 17.11.2026. Preise und Lagerbestände ändern sich, vor einer Bestellung nachprüfen.

## Ziel

Winzige NFC-Tags zur Kennzeichnung von PSA-Material (Karabiner, Schraubglieder, Seile, Schlingen) für die PSA-Prüfung. Vorbild sind die Tags von Scannable, nur deutlich günstiger.

Anforderungen:

- 13,56 MHz, mit normalen Handys lesbar (iPhone und Android)
- so klein wie möglich, passt auf Rundmaterial von 6 bis 10 mm oder unter Schrumpfschlauch
- funktioniert direkt auf Metall, zusätzlich eine Lösung für Nicht-Metall (Seil, Gurtband)
- eindeutige UID ab Werk, kein Beschreiben nötig
- kleine Mengen (10 bis 200 Stück), kein MOQ von 500 oder 1000

## Referenz: Scannable

| Tag | Größe | Oberfläche | Lesedistanz | Preis |
|---|---|---|---|---|
| Carabiner/Hardware Tag (SCN-007) | 4 × 7,3 × 2,2 mm | nur Metall | ca. 4 mm | 150 $ pro 50 |
| Rope Tag (SCN-009) | 4 × 7,3 × 3,2 mm | nur Nicht-Metall | ca. 19 mm | 150 $ pro 50 |
| Under Label Tag | 12 × 22 mm | Nicht-Metall, unter Schrumpfschlauch | keine Angabe | 60 $ pro 50 |

Laut Datenblatt stecken NXP ICODE SLIX, SLIX2 oder NTAG213 drin, je nach Tag-Typ. Der Karabiner-Tag wird mit 2K-Epoxy geklebt (JB Weld ClearWeld), ist IP68 und für -20 bis 70 °C angegeben. Die Tags sind ab Werk mit einer Scannable-URL gesperrt.

Bei europäischen Händlern kostet ein Scannable-Tag rund 2,70 € netto (Hexarope einzeln, Seiltechnik Hannover 135 € netto pro 50 Rope Tags).

## Ergebnis in Kurzform

Bester Fund ist eine Epoxy-Disc mit 6,5 mm Durchmesser und ICODE SLIX bei ZipNFC (UK) für £0,77 pro Stück ab 10. Sie ist für Metall und Nicht-Metall angegeben und hat 3M-Kleber auf der Rückseite. Das ist etwa ein Drittel des Scannable-Preises.

Papertrail, ein Anbieter von PSA-Prüfsoftware, verkauft eine Micro Disc mit denselben Eckdaten (6,5 mm, ICODE SLIX, on-metal, bis 1,5 cm an iPhone und Android) für £78 pro 50 Stück. Die Bauform wird also schon für diesen Zweck eingesetzt.

Einen unabhängigen Test auf rundem Stahl von 6 bis 10 mm gibt es für keinen der Kandidaten. Alle Reichweiten sind Shop-Angaben. Vor einer größeren Bestellung muss getestet werden.

## Kandidaten für Metall

Preise pro Stück. "geprüft" heißt, dass der Preis an der Produktseite nachgesehen wurde.

| Tag | Größe | Chip | 10 Stk. | 100 Stk. | Reichweite laut Shop | Status |
|---|---|---|---|---|---|---|
| ZipNFC Epoxy-Disc, 3M-Kleber | Ø 6,5 × 1 mm | ICODE SLIX | £0,77 | £0,76 | 1,5 cm | geprüft |
| ZipNFC FPC, 3M-Kleber | 5 × 5 × 0,7 mm | ICODE SLIX | £0,65 | £0,64 | keine Angabe | geprüft |
| ZipNFC FPC, 3M-Kleber | 7 × 7 × 0,7 mm | ICODE SLIX | £0,65 | £0,64 | keine Angabe | geprüft |
| ZipNFC Epoxy-Disc, 3M-Kleber | Ø 10 × 1,2 mm | ICODE SLIX | £0,77 | £0,76 | 2 cm | geprüft |
| nfc-tag-shop.de PET On-Metal | 10 × 10 × 0,8 mm | NTAG213 | 1,08 € | 0,82 € | keine Angabe | geprüft |
| GoToTags FPC On-Metal | 7 × 7 × 0,8 mm | NTAG213 | 0,68 $ | 0,66 $ | keine Angabe | geprüft |
| Papertrail Micro Disc | Ø 6,5 mm | ICODE SLIX | nur 50er-Pack | £1,56 (50er-Pack) | 1,5 cm | geprüft |
| Shop NFC Micro Tag, FR4, Kleber | Ø 6 × 1,1 mm | ICODE SLIX2 | 2,50 € | 1,99 € | keine Angabe | geprüft |
| ZipNFC Ferrit-Tag (SAG 0402), ohne Kleber | 4 × 2 × 2 mm | ICODE SLIX2 | £2,04 | £2,02 | unter 5 mm | geprüft |
| nfc-tag-shop.de FPC On-Metal | Ø 8 × 0,85 mm | NTAG213 | 2,98 € | 1,79 € | 8 bis 12 mm | von Agent geprüft |
| AliExpress FPC Anti-Metal | Ø 10 mm | NTAG213 | ca. 0,56 $ | keine Angabe | keine Angabe | nur Suchtreffer |
| AliExpress FPC Anti-Metal | 5 × 5 mm | NTAG213 | 0,27 bis 0,55 $ | keine Angabe | 1 mm laut Listing | nur Suchtreffer |

Hinweise zur Tabelle:

- Die ZipNFC-Tags sind laut Spezifikationstabelle für alle Oberflächen einschließlich Metall geeignet. Bei der 5 × 5 mm Variante nennt der Beschreibungstext 7 × 7 mm, Titel und Tabelle sagen 5 × 5 mm.
- Die 6-mm-Disc mit SLIX2 von ZipNFC (£1,18) ist nicht aufgeführt. Der Seitentitel sagt anti-metal, die Spezifikationstabelle sagt "alle Oberflächen außer Metall".
- nfc-tag-shop.de: Preise inklusive MwSt., Versand in Deutschland kostenlos. Weitere Staffel für den 10 × 10 mm Tag: 0,99 € ab 20, 0,92 € ab 50.
- ZipNFC und GoToTags: Preise ohne Steuer, dazu Versand, Einfuhrumsatzsteuer und meist eine Bearbeitungsgebühr des Paketdienstes. ZipNFC verschickt nach Europa per DHL oder FedEx Express, die Versandkosten stehen nicht auf der Seite.
- GoToTags führt dieselbe FPC-Bauform auch in 5 × 5 mm (0,81 $), rund 8 mm und als Streifen 16 × 6 mm (je 0,68 $). Versand aus den USA oder China.
- Der Ferrit-Tag 4 × 2 × 2 mm ist die kleinste Bauform. Bei DigiKey kostet er einzeln 4,19 $.

## Kandidaten für Nicht-Metall (Seile, Gurtband)

| Tag | Größe | Chip | 10 Stk. | 100 Stk. | Reichweite laut Shop | Status |
|---|---|---|---|---|---|---|
| ZipNFC Epoxy-Disc (siehe oben) | Ø 6,5 × 1 mm | ICODE SLIX | £0,77 | £0,76 | 1,5 cm | geprüft |
| Seritag Micro Label ST1014 | 10 × 10 × 0,18 mm | ICODE SLIX | £0,36 | £0,30 | 16 bis 20 mm | geprüft |
| Murata LXMS33HCNK-171 (Mouser) | 3,2 × 3,2 × 0,75 mm | NFC Type 2, 384 bit | 0,83 $ | 0,66 $ | keine Angabe | geprüft (Octopart) |
| Shop NFC ICODE 3 Sticker | 5,5 × 5,5 mm | ICODE 3 | 0,99 € | 0,75 € | keine Angabe | von Agent geprüft |
| AliExpress Wet Inlay | 20 × 10 mm | NTAG213 | ca. 0,27 $ | keine Angabe | keine Angabe | nur Suchtreffer |
| AliExpress Glaskapsel | 2,12 × 12 mm | NTAG216 | ca. 1 bis 3 € | keine Angabe | keine Angabe | nur Suchtreffer |

Hinweise:

- Die 6,5-mm-Disc ist laut Shop auch ohne Metall lesbar. Eine Sorte würde dann für alles reichen.
- Das Seritag-Label ist flach und billig, funktioniert aber nicht auf Metall. Es gehört unter Schrumpfschlauch.
- Der Murata-Tag hat weder Kleber noch Ferrit. Er ist zum Einbetten gedacht, etwa im Seilende. Verhalten an Metall ist unbekannt.

## Technische Erkenntnisse

**Chipwahl.** Unter etwa 8 mm Tag-Größe ICODE SLIX (ISO 15693) statt NTAG213 nehmen. Serialio hat zwei 4,5 × 1,8 mm große Tags an iPhone 13 bis 15 gemessen. NTAG213 las auf etwa 2 mm, SLIX auf etwa 9 mm. Über einen 5 mm dicken Abstandshalter las nur noch SLIX. Der Test lief nicht auf Metall.

**UID.** Jeder dieser Chips hat ab Werk eine feste, eindeutige Seriennummer (NTAG213 7 Byte, ICODE SLIX und SLIX2 8 Byte). Vorbeschreiben ist nicht nötig. Petzls ePPEcentre arbeitet laut eigener Anleitung mit der UID unprogrammierter Tags.

**Handy.** Android liest die UID mit jeder NFC-App. Am iPhone geht das nur über eine App, weil iOS ohne App lediglich auf eine gespeicherte NDEF-URL reagiert. Die NFC-Antenne sitzt beim iPhone oben an der Rückseite. Rechteckige Tags laut Scannable mit der langen Seite parallel zur langen Handykante halten.

**Nicht kaufen.** Tags mit Fudan F08, S50 oder "MIFARE Classic" sind nicht NFC-Forum-konform und machen am iPhone Ärger. "UID changeable" bedeutet Klon-Chip.

**Anti-Metal bei 5 mm aus China.** Die Angaben sind zweifelhaft. Yanzeo schreibt auf der eigenen Produktseite, der 5 × 5 mm Tag halte nicht auf Metall, während Händler dasselbe Teil als anti-metal verkaufen.

## Montage und Haltbarkeit

- Scannable klebt den Karabiner-Tag mit 2K-Epoxy in eine wenig belastete Zone, am besten in das I-Profil. Stellen, über die Seil läuft, meiden.
- Am Seil kommt der Tag unter Schrumpfschlauch mit Innenkleber, verarbeitet mit Heißluft. Der Schlauch vergrößert den Seildurchmesser und kann das Einfädeln in Geräte behindern.
- Edelrid erlaubt Markierungen am Seil unter transparentem Schrumpfschlauch bis 200 °C und rät von Aufklebern auf tragenden Textilteilen ab. Zu NFC-Tags selbst sagt die Seite nichts.
- Treelax (deutsche PSA-Software) schreibt, dass Chips an Karabinern oft abfallen und auch Scannable-Tags schnell verschleißen können. Ersatz einplanen.
- Eine Herstellerfreigabe für nachträglich aufgeklebte Tags wurde nicht gefunden.

## Sackgassen

- **Glaskapseln:** Kleiner als 2,12 × 12 mm gibt es sie bei 13,56 MHz nicht. Lesen nur am genauen Sweet Spot des Handys.
- **China-Fabriken (Alibaba, Made-in-China, Herstellerseiten):** Preise nur auf Anfrage oder ab MOQ 100 bis 3000. Hy-RFID HY-MO0707 (7 × 7 mm, SLIX2) kostet 0,53 $, aber erst ab 3000 Stück.
- **Deutsche Shops:** FPC On-Metal 5 × 5 mm kostet rund 3 € pro Stück und ist damit teurer als Scannable. Bei nfc-tag-shop.de zudem ausverkauft.
- **Amazon, eBay, Temu:** nichts Brauchbares in dieser Größe, Seiten ließen sich großteils nicht auslesen.
- **Murata LXTBKZMCMG-010 und ähnliche Keramik-Tags (z. B. RFIDHY 4 × 4 × 3 mm):** UHF, mit dem Handy nicht lesbar.
- **NeoSid NeoTAG Plug:** braucht ein Bohrloch, an PSA nicht machbar.
- **Kong NFC Chip 4 × 4 mm:** nur für Kunststoff und Textil, großes Gebinde. Die Metall-Variante von Kong ist 15 × 20 mm.
- **Ferritfolie zum Selberschneiden:** Shop NFC verkauft sie ab 0,25 € pro Stück (0,4 mm, Mindestmenge 20). Ob das unter einem 5-mm-Tag auf Stahl reicht, ist ungetestet.

## Testbestellung

```
ZipNFC (UK)
  10 × Epoxy-Disc 6,5 mm ICODE SLIX     £7,70
  10 × FPC 5 × 5 mm ICODE SLIX          £6,50
  10 × FPC 7 × 7 mm ICODE SLIX          £6,50
  10 × Epoxy-Disc 10 mm ICODE SLIX      £7,70
  Summe                                 £28,40 plus Versand und Einfuhrabgaben

nfc-tag-shop.de (DE)
  10 × PET On-Metal 10 × 10 mm NTAG213  10,80 € inkl. Versand
```

Optional für Seile: 10 × Seritag Micro Label 10 × 10 mm (£3,60 plus Versand).

Testablauf:

1. Jede Bauform auf einen Alu-Karabiner, einen Stahlkarabiner und ein Schraubglied kleben.
2. Mit mindestens einem iPhone und einem Android-Gerät lesen, mit und ohne Hülle.
3. Lesedistanz und Trefferquote notieren, auch mit Schrumpfschlauch darüber.
4. Die 6,5-mm-Disc und das Seritag-Label am Seil unter Schrumpfschlauch prüfen.
5. Nach ein paar Wochen im Betrieb kontrollieren, was noch hält.

Wenn die 6,5-mm-Disc sauber liest, kosten 100 Stück £76 statt rund 270 € netto bei Scannable.

## Offene Punkte

- Versandkosten und Einfuhrabgaben von ZipNFC nach Deutschland
- Lesbarkeit auf rundem Stahl mit den eigenen Handys
- Haltbarkeit von 3M-Kleber gegenüber 2K-Epoxy am Karabiner
- App oder Software, die am iPhone die UID ausliest

## Quellen

Scannable:

- [Datenblatt SCN-007 Carabiner Tag](https://shop.scannable.io/cdn/shop/files/SCN-007_Carabiner_Hardware_NFC_Tag.pdf?v=15512506069243087143)
- [Datenblatt SCN-009 Rope Tag](https://shop.scannable.io/cdn/shop/files/SCN-009_Rope_NFC_Tag.pdf?v=8662589912023035255)
- [Scannable Shop](https://shop.scannable.io/)
- [Scannable: Welche Tags und wie anbringen](https://www.scannable.io/blog/nfc-tags-what-tags-should-i-choose-and-how-do-i-apply-them)
- [Hexarope: Scannable Carabiner Tag](https://hexarope.com/gb/scannable-nfc-tags/1252-carabiner-hardware-nfc-tag-gen2.html)
- [Seiltechnik Hannover: Scannable Rope Tag](https://www.seiltechnik-hannover.eu/absturzsicherung/hardware-markierung-nfc/scannable-rope-tag-50-stk.html)

Kandidaten:

- [ZipNFC Epoxy-Disc 6,5 mm ICODE SLIX](https://zipnfc.com/nfc-tag-epoxy-disc-token-small-3m-glue-icode-slix.html)
- [ZipNFC FPC 5 × 5 mm ICODE SLIX](https://zipnfc.com/nfc-tag-5mmx5mm-fpc-disc-token-small-3m-glue-icode-slix.html)
- [ZipNFC FPC 7 × 7 mm ICODE SLIX](https://zipnfc.com/nfc-tag-7mmx7mm-fpc-disc-token-small-3m-glue-icode-slix-1.html)
- [ZipNFC Epoxy-Disc 10 mm ICODE SLIX](https://zipnfc.com/nfc-tag-10mm-epoxy-disc-token-small-3m-glue-icode-slix.html)
- [ZipNFC Ferrit-Tag 4 × 2 mm ICODE SLIX2](https://zipnfc.com/nfc-tag-micro-pcb-icode-slix2-sl2s2602-anti-metal.html)
- [ZipNFC 6 mm Disc SLIX2 (widersprüchliche Metall-Angabe)](https://zipnfc.com/nfc-6mm-tiny-disc-icode-slix2-sl2s2602.html)
- [ZipNFC Kategorie Micro Tags](https://zipnfc.com/nfc-security-discs/nfc-pcb-tags-boards.html)
- [ZipNFC Versandinfo](https://zipnfc.com/zipnfc-shipping-dispatch-information)
- [nfc-tag-shop.de PET On-Metal 10 × 10 mm](https://www.nfc-tag-shop.de/NFC-Sticker-PET-On-Metal-10-x-10-mm-NTAG213-180-Byte-weiss/68853)
- [nfc-tag-shop.de FPC On-Metal 8 mm](https://www.nfc-tag-shop.de/en/NFC-Sticker-FPC-On-Metal-8-mm-NTAG213-180-Byte-gold/68922)
- [GoToTags On-Metal FPC 7 × 7 mm](https://store.gototags.com/on-metal-fpc-nfc-tag-ntag213-7-x-7-mm-square/)
- [GoToTags On-Metal FPC 5 × 5 mm](https://store.gototags.com/on-metal-fpc-nfc-tag-ntag213-5-x-5-mm-square/)
- [Papertrail Shop](https://shop.papertrail.io/)
- [Papertrail Sample Pack mit Micro Disc](https://shop.papertrail.io/product/nfc-sample-pack-tag-selection)
- [Shop NFC Micro Tag 6 mm On-Metal](https://shopnfc.com/en/industrial-nfc-tags/316-nfc-micro-tags-icode-slix-6mm-round.html)
- [Shop NFC ICODE 3 Sticker 5,5 mm](https://shopnfc.com/en/nfc-stickers/749-nfc-stickers-icode3-copper-5x5mm.html)
- [Shop NFC Ferritfolie](https://shopnfc.com/en/on-metal-nfc-tags/157-ferrite-for-anti-metal-nfc-stickers.html)
- [Seritag ICODE SLIX Micro Tag 10 × 10 mm](https://seritag.com/nfc-tags/icode-slix-micro-tag)
- [Octopart Murata LXMS33HCNK-171](https://octopart.com/part/murata/LXMS33HCNK-171)
- [SAG NFC Ferrite Tag 0402](https://www.sag-rfid.com/product/nfc-ferrite-tag-0402/)
- [DigiKey SAG Ferrite Tag](https://www.digikey.co.uk/en/products/detail/sag/420970545-0230401/22081500)
- [AliExpress NTAG213 RFID Tags](https://www.aliexpress.us/w/wholesale-ntag213-rfid-tag.html)
- [AliExpress NFC Mini Tags](https://www.aliexpress.us/w/wholesale-nfc-mini-tag.html)

Technik, Montage, Sackgassen:

- [Serialio: iPhone-Test winziger NFC-Tags](https://serialio.com/serialio-news/blog/iphone-read-tiny-nfc-tag/)
- [Petzl: NFC/RFID-Chip am Produkt](https://www.petzl.com/gb/en/professional/we-are-petzl/rescue/how-do-i-add-an-nfc-rfid-chip-to-my-product-/-NEWS--PRO-Comment-ajouter-une-puce-NFC_PRO_a7CbK0000000h6bUAA.html)
- [Edelrid: Marking of PPE](https://edelrid.com/eu-en/knowledge/knowledge-base/marking-of-ppe)
- [Treelax: NFC-Chip oder eingravierte Nummer](https://support.treelax-partner.de/wissensdatenbank/nfc-chip-oder-eingravierte-nummer-was-wann-passt)
- [Yanzeo 5 × 5 mm FPC Tag](https://www.yanzeo.com/rfid-write-reader/rfid-tags/5-5mm-bluetooth-nfc-tag-micro-fpc-ntag213-programmable-anti-metal-electronic-rfid-tag-sticker-with-8-12mm-reading-range.html)
- [Hy-RFID HY-MO0707](https://www.rfidtaghy.com/product/hf-tiny-rfid-tag-kings-series)
- [Kong NFC Guidelines (PDF)](https://www.kong.it/upload/files/I_KONG_NFC_Guidelines_rev3.pdf)
