/// Domain models – mirror `packages/models` used by the website so that
/// snapshots stored in the account backend are interchangeable between platforms.
library;

enum Permission { allowed, notAllowed, unconfirmed }

Permission _perm(String? s) => switch (s) {
      'allowed' => Permission.allowed,
      'not_allowed' => Permission.notAllowed,
      _ => Permission.unconfirmed,
    };

String _permStr(Permission p) => switch (p) {
      Permission.allowed => 'allowed',
      Permission.notAllowed => 'not_allowed',
      Permission.unconfirmed => 'unconfirmed',
    };

String permissionLabel(Permission p) => switch (p) {
      Permission.allowed => 'Allowed',
      Permission.notAllowed => 'Not allowed',
      Permission.unconfirmed => 'Unconfirmed',
    };

class TrackRights {
  const TrackRights({
    required this.status,
    required this.streamingPermitted,
    required this.commercialUse,
    required this.advertising,
    required this.license,
    required this.basis,
  });

  /// approved | pending | rejected | blocked
  final String status;
  final bool streamingPermitted;
  final Permission commercialUse;
  final Permission advertising;
  final String? license;
  final String basis;

  factory TrackRights.fromJson(Map<String, dynamic> j) => TrackRights(
        status: j['status'] as String? ?? 'rejected',
        streamingPermitted: j['streamingPermitted'] == true,
        commercialUse: _perm(j['commercialUse'] as String?),
        advertising: _perm(j['advertising'] as String?),
        license: j['license'] as String?,
        basis: j['basis'] as String? ?? '',
      );

  Map<String, dynamic> toJson() => {
        'status': status,
        'streamingPermitted': streamingPermitted,
        'commercialUse': _permStr(commercialUse),
        'advertising': _permStr(advertising),
        'license': license,
        'basis': basis,
      };
}

class Track {
  const Track({
    required this.provider,
    required this.providerTrackId,
    required this.title,
    required this.artist,
    required this.streamUrl,
    required this.duration,
    required this.rights,
    this.artistId,
    this.artwork,
    this.artworkLarge,
    this.genre,
    this.permalink,
    this.tags,
    this.playCount = 0,
    this.live = false,
    this.video = false,
    this.official = false,
    this.language,
    this.year,
    this.album,
  });

  final String provider;
  final String providerTrackId;
  final String title;
  final String artist;
  final String? artistId;
  final String? artwork;
  final String? artworkLarge;
  final String streamUrl;
  final int duration; // seconds
  final String? genre;
  final String? permalink;
  final String? tags;
  final int playCount;
  /// Live radio: no fixed length, no seeking.
  final bool live;
  /// Plays in YouTube's official video player (separate screen, never in the background).
  final bool video;
  /// From the label's or artist's own channel.
  final bool official;
  /// Language code from the source (for example "hi", "en", "bgc"), when it says.
  final String? language;
  final int? year;
  final String? album;
  final TrackRights rights;

  String get key => '$provider:$providerTrackId';

  /// Rights gate: only tracks with confirmed streaming permission are playable.
  bool get playable => streamUrl.isNotEmpty && rights.streamingPermitted && rights.status == 'approved';

  factory Track.fromJson(Map<String, dynamic> j) => Track(
        provider: j['provider'] as String? ?? '',
        providerTrackId: '${j['providerTrackId'] ?? ''}',
        title: j['title'] as String? ?? '',
        artist: j['artist'] as String? ?? 'Unknown artist',
        artistId: j['artistId'] as String?,
        artwork: j['artwork'] as String?,
        artworkLarge: j['artworkLarge'] as String?,
        streamUrl: j['streamUrl'] as String? ?? '',
        duration: (j['duration'] as num?)?.round() ?? 0,
        genre: j['genre'] as String?,
        permalink: j['permalink'] as String?,
        tags: j['tags'] as String?,
        playCount: (j['playCount'] as num?)?.toInt() ?? 0,
        live: j['live'] == true,
        video: j['video'] == true,
        official: j['official'] == true,
        language: j['language'] is String ? j['language'] as String : null,
        year: (j['year'] as num?)?.toInt(),
        album: j['album'] is String ? j['album'] as String : null,
        rights: TrackRights.fromJson((j['rights'] as Map?)?.cast<String, dynamic>() ?? const {}),
      );

  Map<String, dynamic> toJson() => {
        'provider': provider,
        'providerTrackId': providerTrackId,
        'title': title,
        'artist': artist,
        'artistId': artistId,
        'artwork': artwork,
        'artworkLarge': artworkLarge,
        'streamUrl': streamUrl,
        'duration': duration,
        'genre': genre,
        'permalink': permalink,
        'tags': tags,
        'playCount': playCount,
        if (live) 'live': true,
        if (video) 'video': true,
        if (official) 'official': true,
        if (language != null) 'language': language,
        if (year != null) 'year': year,
        if (album != null) 'album': album,
        'rights': rights.toJson(),
      };
}

class Artist {
  const Artist({required this.provider, required this.id, required this.name, this.image, this.bio, this.followers = 0, this.verified = false});
  final String provider;
  final String id;
  final String name;
  final String? image;
  final String? bio;
  final int followers;
  final bool verified;
}

class Collection {
  const Collection({
    required this.provider,
    required this.id,
    required this.title,
    required this.ownerName,
    required this.isAlbum,
    this.artwork,
    this.trackCount = 0,
    this.tracks = const [],
  });
  final String provider;
  final String id;
  final String title;
  final String ownerName;
  final bool isAlbum;
  final String? artwork;
  final int trackCount;
  final List<Track> tracks;
}

class UserPlaylist {
  const UserPlaylist({required this.id, required this.title, required this.tracks, required this.createdAt});
  final String id;
  final String title;
  final List<Track> tracks;
  final String createdAt;

  UserPlaylist copyWith({String? title, List<Track>? tracks}) =>
      UserPlaylist(id: id, title: title ?? this.title, tracks: tracks ?? this.tracks, createdAt: createdAt);

  factory UserPlaylist.fromJson(Map<String, dynamic> j) => UserPlaylist(
        id: j['id'] as String,
        title: j['title'] as String? ?? 'Playlist',
        createdAt: j['createdAt'] as String? ?? '',
        tracks: ((j['tracks'] as List?) ?? const []).map((e) => Track.fromJson((e as Map).cast<String, dynamic>())).toList(),
      );

  Map<String, dynamic> toJson() => {'id': id, 'title': title, 'createdAt': createdAt, 'tracks': tracks.map((t) => t.toJson()).toList()};
}

enum CategoryGroup { language, mood, era, radio, chart, singer }

/// A SAHU MUSIC category: the same list, names and colours as the website
/// (packages/shared CATEGORIES). Its songs come from the website's catalogue (the original songs
/// on YouTube, built with the site), then from the free sources' search for "Load more".
/// Nothing is hard-coded.
class Category {
  const Category(this.slug, this.name, this.blurb, this.tint,
      {required this.group, this.local, this.language, this.queries = const [], this.radioTerms = const [], this.youtubeChart = false});
  final String slug;
  final String name;
  final String blurb;
  /// Two gradient stops for the tile.
  final (int, int) tint;
  final CategoryGroup group;
  /// Name in Hindi, shown under the English name.
  final String? local;
  /// hindi | haryanvi | pahadi | english
  final String? language;
  /// Searches on the free sources (Audius, Internet Archive) for "Load more".
  final List<String> queries;
  /// Live radio stations tagged with / named after these terms.
  final List<String> radioTerms;
  /// YouTube's music chart for India.
  final bool youtubeChart;

  int get color => tint.$1;
}

/// English, Hindi, Pahadi and Haryanvi songs only, and only the original songs.
const categories = <Category>[
  // the four languages
  Category('hindi', 'Hindi', 'New and much-loved Hindi and Bollywood songs', (0xFFE11D48, 0xFF1A0710),
      group: CategoryGroup.language, local: 'हिंदी', language: 'hindi', queries: ['hindi song', 'bollywood']),
  Category('haryanvi', 'Haryanvi', 'Haryanvi hits, from Renuka Panwar to Masoom Sharma', (0xFF16A34A, 0xFF06140B),
      group: CategoryGroup.language, local: 'हरियाणवी', language: 'haryanvi', queries: ['haryanvi']),
  Category('pahadi', 'Pahadi', 'Garhwali, Kumaoni and Himachali songs from the hills', (0xFF0EA5E9, 0xFF04121B),
      group: CategoryGroup.language, local: 'पहाड़ी', language: 'pahadi', queries: ['pahadi', 'garhwali', 'himachali']),
  Category('english', 'English', 'The English songs everyone is playing', (0xFF6366F1, 0xFF0B0B1F),
      group: CategoryGroup.language, local: 'इंग्लिश', language: 'english', queries: ['pop', 'english song']),
  // charts
  Category('bollywood-top', 'Trending in India', 'The most played songs in India right now', (0xFFF43F5E, 0xFF141414),
      group: CategoryGroup.chart, language: 'hindi', youtubeChart: true),
  // moods (Hindi)
  Category('romantic', 'Romantic', 'Love songs', (0xFFDB2777, 0xFF1A0612),
      group: CategoryGroup.mood, local: 'प्यार', language: 'hindi', queries: ['romantic hindi', 'love song hindi']),
  Category('sad', 'Sad', 'For the quiet hours', (0xFF475569, 0xFF0B0F16), group: CategoryGroup.mood, local: 'दर्द', language: 'hindi', queries: ['sad hindi']),
  Category('party', 'Party', 'Turn it up', (0xFFC026D3, 0xFF160619), group: CategoryGroup.mood, local: 'पार्टी', language: 'hindi', queries: ['party hindi']),
  Category('old-hindi', 'Purane Gaane', 'Golden-era Hindi film songs', (0xFFB45309, 0xFF170D04),
      group: CategoryGroup.mood, local: 'पुराने गाने', language: 'hindi', queries: ['old hindi', 'kishore kumar']),
  Category('bhajan', 'Bhajan', 'Bhajans, aarti and devotional songs', (0xFFEA580C, 0xFF1A0A03),
      group: CategoryGroup.mood, local: 'भजन', language: 'hindi', queries: ['bhajan', 'aarti']),
  Category('ghazal-qawwali', 'Ghazal & Sufi', 'Ghazals, qawwali and sufi songs', (0xFFA16207, 0xFF170F03),
      group: CategoryGroup.mood, local: 'ग़ज़ल', language: 'hindi', queries: ['ghazal', 'qawwali']),
  // decades of Hindi film songs (recorded film songs start in 1931); filled from the website's catalogue
  Category('1930s-1940s', '1930 – 1950', 'The first Hindi film songs: K. L. Saigal, Noor Jehan, Shamshad Begum', (0xFF78716C, 0xFF0F0E0D),
      group: CategoryGroup.era, local: 'शुरुआती दौर', language: 'hindi'),
  Category('1950s', '1950 – 1960', 'Talat Mahmood, Geeta Dutt, Hemant Kumar and the golden fifties', (0xFFA8A29E, 0xFF100F0E),
      group: CategoryGroup.era, local: '50 के गाने', language: 'hindi'),
  Category('1960s', '1960 – 1970', 'Mohammed Rafi, Lata Mangeshkar and the sixties', (0xFFB45309, 0xFF170D04),
      group: CategoryGroup.era, local: '60 के गाने', language: 'hindi'),
  Category('1970s', '1970 – 1980', 'Kishore Kumar, R. D. Burman and the seventies', (0xFFC2410C, 0xFF1A0A03),
      group: CategoryGroup.era, local: '70 के गाने', language: 'hindi'),
  Category('1980s', '1980 – 1990', 'Bappi Lahiri, Laxmikant–Pyarelal and the eighties', (0xFFBE185D, 0xFF1A0510),
      group: CategoryGroup.era, local: '80 के गाने', language: 'hindi'),
  Category('90s-classics', '1990 – 2000', 'Kumar Sanu, Udit Narayan, Alka Yagnik and the 90s', (0xFF7C3AED, 0xFF100720),
      group: CategoryGroup.era, local: '90 के गाने', language: 'hindi', queries: ['90s hindi', 'kumar sanu']),
  Category('2000s', '2000 – 2010', 'Sonu Nigam, Shreya Ghoshal, Himesh and the 2000s', (0xFF0E7490, 0xFF04151A),
      group: CategoryGroup.era, local: '2000 के गाने', language: 'hindi'),
  Category('2010s', '2010 – 2020', 'Arijit Singh, Atif Aslam and the 2010s', (0xFF4F46E5, 0xFF0B0A1F),
      group: CategoryGroup.era, local: '2010 के गाने', language: 'hindi'),
  Category('2020s', '2020 – 2026', 'The newest Hindi songs, 2020 to today', (0xFFE11D48, 0xFF1A0710),
      group: CategoryGroup.era, local: 'नए गाने', language: 'hindi'),
  // live radio (Hindi stations)
  Category('bollywood-radio', 'Bollywood Radio', 'Live Bollywood stations playing full songs non-stop', (0xFFBE123C, 0xFF141414),
      group: CategoryGroup.radio, language: 'hindi', radioTerms: ['bollywood', 'hindi']),
  Category('retro-radio', 'Retro Hindi Radio', 'Live stations for 90s and golden-era Hindi songs', (0xFF92400E, 0xFF141414),
      group: CategoryGroup.radio, language: 'hindi', radioTerms: ['bollywood 90s', 'retro bollywood', 'purane', 'old hindi', 'kishore', 'rafi', 'lata', 'mukesh']),
  Category('bhakti-radio', 'Bhakti Radio', 'Live bhajan and devotional stations', (0xFFC2410C, 0xFF141414),
      group: CategoryGroup.radio, language: 'hindi', radioTerms: ['bhajan', 'devotional', 'hindu', 'bhakti']),
  // singers: their own songs come from the website's catalogue (YouTube, built with the site)
  Category('arijit-singh', 'Arijit Singh', 'Hindi songs sung by Arijit Singh', (0xFFE11D48, 0xFF1A0710),
      group: CategoryGroup.singer, local: 'अरिजीत सिंह', language: 'hindi'),
  Category('shreya-ghoshal', 'Shreya Ghoshal', 'Hindi songs sung by Shreya Ghoshal', (0xFFE11D48, 0xFF1A0710),
      group: CategoryGroup.singer, local: 'श्रेया घोषाल', language: 'hindi'),
  Category('kishore-kumar', 'Kishore Kumar', 'Hindi songs sung by Kishore Kumar', (0xFFE11D48, 0xFF1A0710),
      group: CategoryGroup.singer, local: 'किशोर कुमार', language: 'hindi'),
  Category('lata-mangeshkar', 'Lata Mangeshkar', 'Hindi songs sung by Lata Mangeshkar', (0xFFE11D48, 0xFF1A0710),
      group: CategoryGroup.singer, local: 'लता मंगेशकर', language: 'hindi'),
  Category('mohammed-rafi', 'Mohammed Rafi', 'Hindi songs sung by Mohammed Rafi', (0xFFE11D48, 0xFF1A0710),
      group: CategoryGroup.singer, local: 'मोहम्मद रफ़ी', language: 'hindi'),
  Category('sonu-nigam', 'Sonu Nigam', 'Hindi songs sung by Sonu Nigam', (0xFFE11D48, 0xFF1A0710),
      group: CategoryGroup.singer, local: 'सोनू निगम', language: 'hindi'),
  Category('atif-aslam', 'Atif Aslam', 'Hindi songs sung by Atif Aslam', (0xFFE11D48, 0xFF1A0710),
      group: CategoryGroup.singer, local: 'आतिफ़ असलम', language: 'hindi'),
  Category('jubin-nautiyal', 'Jubin Nautiyal', 'Hindi songs sung by Jubin Nautiyal', (0xFFE11D48, 0xFF1A0710),
      group: CategoryGroup.singer, local: 'जुबिन नौटियाल', language: 'hindi'),
  Category('neha-kakkar', 'Neha Kakkar', 'Hindi songs sung by Neha Kakkar', (0xFFE11D48, 0xFF1A0710),
      group: CategoryGroup.singer, local: 'नेहा कक्कड़', language: 'hindi'),
  Category('kumar-sanu', 'Kumar Sanu', 'Hindi songs sung by Kumar Sanu', (0xFFE11D48, 0xFF1A0710),
      group: CategoryGroup.singer, local: 'कुमार सानू', language: 'hindi'),
  Category('masoom-sharma', 'Masoom Sharma', 'Haryanvi songs sung by Masoom Sharma', (0xFF16A34A, 0xFF06140B),
      group: CategoryGroup.singer, local: 'मासूम शर्मा', language: 'haryanvi'),
  Category('renuka-panwar', 'Renuka Panwar', 'Haryanvi songs sung by Renuka Panwar', (0xFF16A34A, 0xFF06140B),
      group: CategoryGroup.singer, local: 'रेणुका पंवार', language: 'haryanvi'),
  Category('sapna-choudhary', 'Sapna Choudhary', 'Haryanvi songs sung by Sapna Choudhary', (0xFF16A34A, 0xFF06140B),
      group: CategoryGroup.singer, local: 'सपना चौधरी', language: 'haryanvi'),
  Category('ajay-hooda', 'Ajay Hooda', 'Haryanvi songs sung by Ajay Hooda', (0xFF16A34A, 0xFF06140B),
      group: CategoryGroup.singer, local: 'अजय हुड्डा', language: 'haryanvi'),
  Category('gulzaar-chhaniwala', 'Gulzaar Chhaniwala', 'Haryanvi songs sung by Gulzaar Chhaniwala', (0xFF16A34A, 0xFF06140B),
      group: CategoryGroup.singer, local: 'गुलज़ार छानीवाला', language: 'haryanvi'),
  Category('amanraj-gill', 'Amanraj Gill', 'Haryanvi songs sung by Amanraj Gill', (0xFF16A34A, 0xFF06140B),
      group: CategoryGroup.singer, local: 'अमनराज गिल', language: 'haryanvi'),
  Category('raju-punjabi', 'Raju Punjabi', 'Haryanvi songs sung by Raju Punjabi', (0xFF16A34A, 0xFF06140B),
      group: CategoryGroup.singer, local: 'राजू पंजाबी', language: 'haryanvi'),
  Category('diler-kharkiya', 'Diler Kharkiya', 'Haryanvi songs sung by Diler Kharkiya', (0xFF16A34A, 0xFF06140B),
      group: CategoryGroup.singer, local: 'दिलेर खरकिया', language: 'haryanvi'),
  Category('narendra-singh-negi', 'Narendra Singh Negi', 'Pahadi songs sung by Narendra Singh Negi', (0xFF0EA5E9, 0xFF04121B),
      group: CategoryGroup.singer, local: 'नरेंद्र सिंह नेगी', language: 'pahadi'),
  Category('inder-arya', 'Inder Arya', 'Pahadi songs sung by Inder Arya', (0xFF0EA5E9, 0xFF04121B),
      group: CategoryGroup.singer, local: 'इंदर आर्या', language: 'pahadi'),
  Category('pritam-bhartwan', 'Pritam Bhartwan', 'Pahadi songs sung by Pritam Bhartwan', (0xFF0EA5E9, 0xFF04121B),
      group: CategoryGroup.singer, local: 'प्रीतम भरतवाण', language: 'pahadi'),
  Category('gajendra-rana', 'Gajendra Rana', 'Pahadi songs sung by Gajendra Rana', (0xFF0EA5E9, 0xFF04121B),
      group: CategoryGroup.singer, local: 'गजेंद्र राणा', language: 'pahadi'),
  Category('taylor-swift', 'Taylor Swift', 'English songs sung by Taylor Swift', (0xFF6366F1, 0xFF0B0B1F),
      group: CategoryGroup.singer, local: 'टेलर स्विफ़्ट', language: 'english'),
  Category('ed-sheeran', 'Ed Sheeran', 'English songs sung by Ed Sheeran', (0xFF6366F1, 0xFF0B0B1F),
      group: CategoryGroup.singer, local: 'एड शीरन', language: 'english'),
  Category('the-weeknd', 'The Weeknd', 'English songs sung by The Weeknd', (0xFF6366F1, 0xFF0B0B1F),
      group: CategoryGroup.singer, local: 'द वीकेंड', language: 'english'),
  Category('justin-bieber', 'Justin Bieber', 'English songs sung by Justin Bieber', (0xFF6366F1, 0xFF0B0B1F),
      group: CategoryGroup.singer, local: 'जस्टिन बीबर', language: 'english'),
  Category('billie-eilish', 'Billie Eilish', 'English songs sung by Billie Eilish', (0xFF6366F1, 0xFF0B0B1F),
      group: CategoryGroup.singer, local: 'बिली आइलिश', language: 'english'),
  Category('dua-lipa', 'Dua Lipa', 'English songs sung by Dua Lipa', (0xFF6366F1, 0xFF0B0B1F),
      group: CategoryGroup.singer, local: 'दुआ लीपा', language: 'english'),
  Category('bruno-mars', 'Bruno Mars', 'English songs sung by Bruno Mars', (0xFF6366F1, 0xFF0B0B1F),
      group: CategoryGroup.singer, local: 'ब्रूनो मार्स', language: 'english'),
  Category('ariana-grande', 'Ariana Grande', 'English songs sung by Ariana Grande', (0xFF6366F1, 0xFF0B0B1F),
      group: CategoryGroup.singer, local: 'एरियाना ग्रांडे', language: 'english'),
];

Iterable<Category> categoriesIn(CategoryGroup g) => categories.where((c) => c.group == g);
Category? categoryBySlug(String slug) => categories.where((c) => c.slug == slug).firstOrNull;

String formatDuration(Duration d) {
  final s = d.inSeconds < 0 ? 0 : d.inSeconds;
  final m = s ~/ 60, sec = (s % 60).toString().padLeft(2, '0');
  return m >= 60 ? '${m ~/ 60}:${(m % 60).toString().padLeft(2, '0')}:$sec' : '$m:$sec';
}
