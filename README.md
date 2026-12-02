# Ses Odası

Arkadaşlarınla davet bağlantısı üzerinden tarayıcıda sesli konuşmak için küçük bir web uygulaması.

## Yerel kullanım

1. Node.js 18 veya üstünü kur.
2. Proje klasöründe `npm install` çalıştır.
3. `npm start` ile sunucuyu başlat.
4. `http://localhost:3000` adresini aç.

## Özellikler

- WebRTC ile doğrudan tarayıcılar arası düşük gecikmeli sesli sohbet
- Konuşma algılama (Voice Activity Detection) ve yeşil konuşma halkası
- Susturma durumu senkronizasyonu ve kişi bazlı ses seviyesi kontrolü
- Web Audio API ile bildirim sesleri ve canlı mikrofon testi (loopback)
- Bağlantı koptuğunda otomatik yeniden bağlanma (auto-reconnect)
- Masaüstü tarayıcılarda ses giriş/çıkış cihazı seçimi ve klavye kısayolları (`M` veya `Space`)
- Kişiye özel renkli oda içi hızlı mesaj/bağlantı paylaşımı
