# Ses Odası

Arkadaşlarınla davet bağlantısı üzerinden tarayıcıda sesli konuşmak, ekran paylaşmak ve dizi/film oynatımını senkronize etmek için web uygulaması + tarayıcı eklentisi.

## Yerel kullanım

1. Node.js 18 veya üstünü kur.
2. Proje klasöründe `npm install` çalıştır.
3. `npm start` ile sunucuyu başlat.
4. `http://localhost:3000` adresini aç.

## Birlikte Dizi İzleme Eklentisi (`extension/` klasörü)

1. Chrome, Edge veya Brave'de `chrome://extensions` adresini aç.
2. Sağ üstten **Geliştirici modu (Developer mode)** anahtarını aç.
3. **Paketlenmemiş öğe yükle (Load unpacked)** butonuna bas ve proje içindeki `extension` klasörünü seç.
4. Ses Odası uygulamasında açık olan oda kodunu kopyala (veya eklenti popup'ına sunucu adresini + oda kodunu yazıp **Bağlan**'a bas).
5. Netflix, Prime Video, Disney+, YouTube veya herhangi bir dizi sitesini açtığında oynat/duraklat/ileri-geri sarma hareketleri odadaki diğer kişiyle anında senkronize olur.
