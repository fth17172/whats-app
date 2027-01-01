# AETHER Liquid Glass (v2)

## Özellikler
- **Kullanıcılar:** Fatih, Fettah, Öbaspi, Akçınar (ayrı oda anahtarı `dm:a:b`, kişi değiştirme).
- **Arayüz:** iOS 27 Liquid Glass, dinamik aurora katmanları, yaylanan animasyonlar, `Plus Jakarta Sans` + `Space Grotesk` tipografi, Android/PC duyarlı tasarım.
- **Mesajlaşma & Medya:** Giphy entegrasyonu (`51TlBLGoCO8avcYpV5xml3Z1iEiyfVOD`), YouTube embed, IndexedDB kalıcı dosya deposu (çık-girde silinmez), indirmeden önizleme modalı, tepki, düzenleme, silme, sabitleme, yanıtlama, arama, `✓` / `✓✓` / mavi `✓✓` tikler.
- **Aramalar:** Tam ekran görüntülü arama sahnesi (PIP yerel kamera, odak değiştirme, süre sayacı, mikrofon/kamera/ekran paylaşımı), sesli arama ekranı, zil sesi, Aç/Reddet.
- **PWA & Web Push:** Gerçek manifest + Service Worker, **PWA Yükle** butonu, açıkken/arka planda anında bildirim + `/api/push` (VAPID) ile kapalıyken bildirim.

## Vercel Ortam Değişkenleri
- `VAPID_PUBLIC_KEY` = `BL-lsgYhdq3b07nEP83QJeOj4TDE8FVZdC556WsvZxyK_n12grv0Ymj3yWNR4de_I4z0o_IefbXNjhUQQ3LNdQI`
- `VAPID_PRIVATE_KEY` = `mvWgb7i3Wc9RkugeybX2wmtk9ggUI7MTsgZpnqJiQpo`
- `VAPID_SUBJECT` = `mailto:admin@aether.local`

## Supabase SQL
`supabase.sql` dosyasını Supabase SQL Editor'de çalıştır.
