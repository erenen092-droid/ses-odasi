# Ses Odası

Arkadaşlarınla davet bağlantısı üzerinden tarayıcıda sesli konuşmak için küçük bir web uygulaması.

## Yerel kullanım

1. Node.js 18 veya üstünü kur.
2. Proje klasöründe `npm install` çalıştır.
3. `npm start` ile sunucuyu başlat.
4. `http://localhost:3000` adresini aç.

Mikrofon erişimi yerel kullanımda `localhost` üzerinde çalışır. İnternete açarken HTTPS destekleyen bir sunucuya dağıtım gerekir; WebSocket bağlantısı HTTPS üzerinde otomatik olarak güvenli moda geçer.

## İnternete yayımlama (Render)

Projede `render.yaml` hazır. Render, GitHub deposundan bu dosyayı okuyarak Frankfurt bölgesinde ücretsiz bir Node web servisi oluşturabilir.

1. Projeyi GitHub'da yeni bir depoya yükle.
2. Render'da **New → Blueprint** seçeneğinden GitHub deposunu bağla.
3. `ses-odasi` servisini incele ve ücretsiz planla oluştur.
4. Yayın tamamlanınca Render'ın verdiği `https://...onrender.com` adresini arkadaşlarınla paylaş.
5. Mobil veri (4.5G/5G) üzerinden sorunsuz bağlantı için Render'da **Environment** sekmesine ücretsiz bir TURN servisi (örneğin Metered.ca) bilgilerini `TURN_URL`, `TURN_USERNAME` ve `TURN_CREDENTIAL` olarak ekle.
