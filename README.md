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

Render'ın ücretsiz servisi 15 dakika gelen trafik olmadığında uykuya geçebilir; ilk açılış yaklaşık bir dakika sürebilir. O sırada açık WebSocket bağlantıları kapanabilir. Bu nedenle ilk aşamada arkadaşlarla deneme için kullan; kesintisiz kullanım istersen ücretli, uyumayan bir sunucuya geçmek gerekir.

## İlk sürümün sınırları

- Odalar en fazla 8 kişiliktir ve uygulama yeniden başlatılınca oda durumu sıfırlanır.
- Ses, WebRTC ile katılımcıların tarayıcıları arasında doğrudan aktarılır. Bu nedenle küçük arkadaş grupları için uygundur.
- Bazı ağlar doğrudan WebRTC bağlantısını engelleyebilir. Daha iyi erişim için dağıtımda bir TURN servisi yapılandırılmalıdır; bu sürümde TURN bilgileri henüz eklenmemiştir.
- Oda kodları tahmin edilebilir kısa davet kodlarıdır; özel veya hassas konuşmalar için erişim kontrolü henüz yoktur.
- Görünen ad ve gelen ses düzeyi tarayıcıda saklanır. Odaya katılım mikrofon izninden önce başlar; mikrofon reddedilirse katılımcılar yine listelenir ve izin daha sonra tekrar istenebilir.
- Ses çıkış cihazı seçimi `selectAudioOutput` / `setSinkId` desteği olan tarayıcılarda açılır. Mobilde Ahize/Hoparlör düğmeleri desteklenen Audio Session API'ye rota isteği gönderir; cihaz ve tarayıcı uygulamıyorsa telefonun ses menüsü kullanılmalıdır.
