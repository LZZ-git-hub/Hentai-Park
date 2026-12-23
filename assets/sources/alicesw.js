(function () {
  'use strict';
  const HOME = 'https://www.alicesw.com';
  const API = HOME + '/api/v1/';
  const PAGE_SIZE = 20;
  const ID_RE = /^[1-9]\d{0,9}$/;
  let categoryCache = null;
  let rankingCache = null;

  function bookId(value) {
    const id = String(value ?? '').trim();
    if (!ID_RE.test(id)) throw Park.error('NOT_FOUND', '作品编号无效');
    return id;
  }
  function clean(value) {
    return typeof value === 'string' ? value.replace(/\r\n?/g, '\n').trim() : '';
  }
  function summary(value, max) {
    let text = clean(value);
    if (!text || text === '暂无简介') return '';
    if (max) {
      const chars = Array.from(text);
      if (chars.length > max) text = chars.slice(0, max).join('') + '…';
    }
    return text;
  }
  function coverUrl(value) {
    const raw = clean(value);
    if (!raw) return '';
    try {
      const url = new URL(raw, HOME);
      if (url.protocol !== 'https:' || url.username || url.password) return '';
      return url.href;
    } catch (_) {
      return '';
    }
  }
  function authorNames(book) {
    const values = [
      book?.original_author,
      book?.author?.pen_name,
      book?.author_name,
    ];
    const out = [];
    const seen = new Set();
    for (const value of values) {
      const name = clean(value).replace(/^\s*作\s*者\s*[：:]\s*/, '');
      if (!name || name === '未知' || seen.has(name)) continue;
      seen.add(name);
      out.push(name);
    }
    return out;
  }
  function tagNames(book) {
    if (!Array.isArray(book?.tags)) return [];
    const out = [];
    const seen = new Set();
    for (const tag of book.tags) {
      const name = clean(typeof tag === 'string' ? tag : tag?.name);
      if (!name || seen.has(name)) continue;
      seen.add(name);
      out.push(name);
    }
    return out;
  }
  function itemOf(book) {
    if (!book || typeof book !== 'object' || !ID_RE.test(String(book.id ?? ''))) {
      throw Park.error('PARSE', '站点响应格式无效');
    }
    const title = clean(book.title);
    if (!title) throw Park.error('PARSE', '作品数据无效');
    return {
      id: String(book.id),
      title,
      subtitle: summary(book.synopsis, 300),
      authors: authorNames(book),
      category: clean(book.category?.name),
      tags: tagNames(book),
      uploaded: clean(book.updated_at || book.last_chapter_at || book.created_at),
      cover: coverUrl(book.cover_url),
      language: 'zh',
      mediaKind: 'novel',
    };
  }
  function pageOf(data, key, page) {
    if (!data || !Array.isArray(data[key])) {
      throw Park.error('PARSE', '站点响应格式无效');
    }
    const totalPages = Number(data.total_pages ?? data.max_page);
    if (!Number.isFinite(totalPages) || totalPages < 0) {
      throw Park.error('PARSE', '站点响应格式无效');
    }
    return {
      items: data[key].map(itemOf),
      page,
      hasNext: page < totalPages,
    };
  }
  async function api(source, path, params) {
    const url = new URL(path, API);
    for (const [key, value] of Object.entries(params || {})) {
      if (value !== undefined && value !== null) {
        url.searchParams.set(key, String(value));
      }
    }
    const response = await source.http.get(url.href);
    if (response.status === 404) throw Park.error('NOT_FOUND', '小说不存在');
    if (response.status < 200 || response.status >= 300) {
      let payload = null;
      try {
        payload = JSON.parse(response.body);
      } catch (_) {}
      if (payload && typeof payload === 'object') {
        throw Park.error('PARSE', '站点接口返回错误');
      }
      source.http.ensureOk(response);
    }
    let json;
    try {
      json = JSON.parse(response.body);
    } catch (_) {
      throw Park.error('PARSE', '站点响应格式无效');
    }
    if (!json || typeof json !== 'object' || !('data' in json)) {
      throw Park.error('PARSE', '站点响应格式无效');
    }
    if (json.code !== undefined && json.code !== 0 && json.code !== 200) {
      throw Park.error('PARSE', '站点接口返回错误');
    }
    return json.data;
  }
  async function categories(source) {
    if (categoryCache && Date.now() - categoryCache.at < 120000) {
      return categoryCache.values;
    }
    const data = await api(source, 'categories');
    if (!Array.isArray(data)) throw Park.error('PARSE', '站点响应格式无效');
    const values = [];
    const seen = new Set();
    for (const item of data) {
      if (!item || item.is_active === false) continue;
      const value = String(item.id ?? '').trim();
      const label = clean(item.name);
      if (!ID_RE.test(value) || !label || label.length > 256 || seen.has(value)) continue;
      seen.add(value);
      values.push({ value, label });
    }
    if (!values.length || values.length > 499) {
      throw Park.error('PARSE', '分类不可用');
    }
    categoryCache = { at: Date.now(), values };
    return values;
  }
  async function rankingBlock(source) {
    if (rankingCache && Date.now() - rankingCache.at < 120000) {
      return rankingCache.block;
    }
    const data = await api(source, 'operations/blocks', { placement: 'ranking' });
    if (!Array.isArray(data)) throw Park.error('PARSE', '站点响应格式无效');
    const blocks = data
      .filter(
        (block) =>
          block &&
          block.is_active !== false &&
          ID_RE.test(String(block.id ?? '')),
      )
      .sort((a, b) => (Number(a.sort_order) || 0) - (Number(b.sort_order) || 0));
    if (!blocks.length) throw Park.error('PARSE', '排行不可用');
    rankingCache = { at: Date.now(), block: blocks[0] };
    return blocks[0];
  }

  Park.register({
    i18n: {
      "zh-Hant": {
        "爱丽丝书屋": "愛麗絲書屋",
        "中文小说，支持排行、分类、搜索与章节目录；正文阅读为实验功能": "中文小說，支援排行、分類、搜尋與章節目錄；正文閱讀為實驗功能",
        "章节正文尚未加载，请重试": "章節正文尚未載入，請重試",
        "排行": "排行",
        "最新": "最新",
        "分类": "分類",
        "全部": "全部",
        "未知列表": "未知列表",
        "作品数据无效": "作品資料無效",
        "作品编号无效": "作品編號無效",
        "小说不存在": "小說不存在",
        "小说目录为空": "小說目錄為空",
        "站点响应格式无效": "站點回應格式無效",
        "站点接口返回错误": "站點介面回傳錯誤",
        "排行不可用": "排行不可用",
        "分类不可用": "分類不可用",
        "分类无效": "分類無效"
      },
      "ja": {
        "爱丽丝书屋": "アリス書屋",
        "中文小说，支持排行、分类、搜索与章节目录；正文阅读为实验功能": "中国語小説。ランキング、カテゴリ、検索、章目次に対応。本文閲覧は試験機能です",
        "章节正文尚未加载，请重试": "本文がまだ読み込まれていません。再試行してください",
        "排行": "ランキング",
        "最新": "最新",
        "分类": "カテゴリ",
        "全部": "すべて",
        "未知列表": "不明なリスト",
        "作品数据无效": "作品データが無効です",
        "作品编号无效": "作品番号が無効です",
        "小说不存在": "小説が見つかりません",
        "小说目录为空": "小説の目次が空です",
        "站点响应格式无效": "サイトの応答形式が無効です",
        "站点接口返回错误": "サイトAPIがエラーを返しました",
        "排行不可用": "ランキングを利用できません",
        "分类不可用": "カテゴリを利用できません",
        "分类无效": "カテゴリが無効です"
      },
      "ko": {
        "爱丽丝书屋": "앨리스 서점",
        "中文小说，支持排行、分类、搜索与章节目录；正文阅读为实验功能": "중국어 소설. 순위, 분류, 검색, 장 목차 지원. 본문 읽기는 실험 기능입니다",
        "章节正文尚未加载，请重试": "본문이 아직 로드되지 않았습니다. 다시 시도하세요",
        "排行": "순위",
        "最新": "최신",
        "分类": "분류",
        "全部": "전체",
        "未知列表": "알 수 없는 목록",
        "作品数据无效": "작품 데이터가 올바르지 않습니다",
        "作品编号无效": "작품 번호가 올바르지 않습니다",
        "小说不存在": "소설이 존재하지 않습니다",
        "小说目录为空": "소설 목차가 비어 있습니다",
        "站点响应格式无效": "사이트 응답 형식이 올바르지 않습니다",
        "站点接口返回错误": "사이트 API가 오류를 반환했습니다",
        "排行不可用": "순위를 사용할 수 없습니다",
        "分类不可用": "분류를 사용할 수 없습니다",
        "分类无效": "분류가 올바르지 않습니다"
      },
      "en": {
        "爱丽丝书屋": "Alice Library",
        "中文小说，支持排行、分类、搜索与章节目录；正文阅读为实验功能": "Chinese novels with rankings, categories, search and chapter lists. Reading is experimental.",
        "章节正文尚未加载，请重试": "Chapter text has not loaded yet. Please try again.",
        "排行": "Rankings",
        "最新": "Latest",
        "分类": "Categories",
        "全部": "All",
        "未知列表": "Unknown feed",
        "作品数据无效": "Invalid work data",
        "作品编号无效": "Invalid work ID",
        "小说不存在": "Novel not found",
        "小说目录为空": "Novel chapter list is empty",
        "站点响应格式无效": "Invalid site response format",
        "站点接口返回错误": "Site API returned an error",
        "排行不可用": "Rankings unavailable",
        "分类不可用": "Categories unavailable",
        "分类无效": "Invalid category"
      },
      "es": {
        "爱丽丝书屋": "Biblioteca Alice",
        "中文小说，支持排行、分类、搜索与章节目录；正文阅读为实验功能": "Novelas en chino con rankings, categorías, búsqueda y listas de capítulos. La lectura es experimental.",
        "章节正文尚未加载，请重试": "El texto del capítulo aún no se ha cargado. Inténtalo de nuevo.",
        "排行": "Ranking",
        "最新": "Novedades",
        "分类": "Categorías",
        "全部": "Todo",
        "未知列表": "Lista desconocida",
        "作品数据无效": "Datos de obra no válidos",
        "作品编号无效": "ID de obra no válido",
        "小说不存在": "Novela no encontrada",
        "小说目录为空": "La lista de capítulos está vacía",
        "站点响应格式无效": "Formato de respuesta del sitio no válido",
        "站点接口返回错误": "La API del sitio devolvió un error",
        "排行不可用": "Ranking no disponible",
        "分类不可用": "Categorías no disponibles",
        "分类无效": "Categoría no válida"
      },
      "ru": {
        "爱丽丝书屋": "Библиотека Алисы",
        "中文小说，支持排行、分类、搜索与章节目录；正文阅读为实验功能": "Китайские романы: рейтинги, категории, поиск и оглавление. Чтение текста — экспериментальная функция.",
        "章节正文尚未加载，请重试": "Текст главы ещё не загрузился. Повторите попытку.",
        "排行": "Рейтинг",
        "最新": "Новинки",
        "分类": "Категории",
        "全部": "Все",
        "未知列表": "Неизвестный список",
        "作品数据无效": "Недопустимые данные произведения",
        "作品编号无效": "Недопустимый номер произведения",
        "小说不存在": "Роман не найден",
        "小说目录为空": "Оглавление романа пусто",
        "站点响应格式无效": "Недопустимый формат ответа сайта",
        "站点接口返回错误": "API сайта вернул ошибку",
        "排行不可用": "Рейтинг недоступен",
        "分类不可用": "Категории недоступны",
        "分类无效": "Недопустимая категория"
      },
      "ar": {
        "爱丽丝书屋": "مكتبة أليس",
        "中文小说，支持排行、分类、搜索与章节目录；正文阅读为实验功能": "روايات صينية مع التصنيفات والبحث وفهرس الفصول. قراءة النص ميزة تجريبية.",
        "章节正文尚未加载，请重试": "لم يتم تحميل نص الفصل بعد. حاول مرة أخرى.",
        "排行": "الترتيب",
        "最新": "الأحدث",
        "分类": "التصنيفات",
        "全部": "الكل",
        "未知列表": "قائمة غير معروفة",
        "作品数据无效": "بيانات العمل غير صالحة",
        "作品编号无效": "رقم العمل غير صالح",
        "小说不存在": "الرواية غير موجودة",
        "小说目录为空": "فهرس الرواية فارغ",
        "站点响应格式无效": "تنسيق استجابة الموقع غير صالح",
        "站点接口返回错误": "أعادت واجهة الموقع خطأً",
        "排行不可用": "الترتيب غير متاح",
        "分类不可用": "التصنيفات غير متاحة",
        "分类无效": "تصنيف غير صالح"
      }
    },
    key: 'alicesw',
    name: '爱丽丝书屋',
    version: '0.0.4',
    minAppVersion: '0.9.2',
    type: 'novel',
    category: 'novel',
    language: 'zh',
    color: '#6F4BD8',
    homepage: HOME,
    domains: ['alicesw.com'],
    description: '中文小说，支持排行、分类、搜索与章节目录；正文阅读为实验功能',
    network: { mode: 'native', vpnHint: true },
    linkPatterns: ['alicesw\\.com/books/([0-9]+)'],
    idPattern: '^[1-9]\\d{0,9}$',
    defaultFeed: 'rank',
    feeds: [
      { key: 'rank', label: '排行' },
      { key: 'latest', label: '最新' },
      {
        key: 'categories',
        label: '分类',
        options: [
          {
            key: 'category',
            label: '分类',
            type: 'select',
            default: '',
            dynamic: true,
            values: [],
          },
        ],
      },
    ],
    async filterOptions(request) {
      if (
        request.scope !== 'feed' ||
        request.feed !== 'categories' ||
        request.filter !== 'category'
      ) {
        return [];
      }
      return [
        { value: '', label: '全部' },
        ...(await categories(this)),
      ];
    },
    async feed(key, request) {
      const page = Math.max(1, Math.floor(Number(request.page) || 1));
      if (key === 'rank') {
        const block = await rankingBlock(this);
        const params = { page, page_size: PAGE_SIZE };
        if (block.period) params.period = block.period;
        const data = await api(
          this,
          `operations/blocks/${encodeURIComponent(block.id)}/books`,
          params,
        );
        return pageOf(data, 'books', page);
      }
      if (key === 'latest') {
        const data = await api(this, 'books', { page, page_size: PAGE_SIZE });
        return pageOf(data, 'books', page);
      }
      if (key === 'categories') {
        const category = String(request.options?.category || '').trim();
        if (category) {
          const options = await categories(this);
          if (!options.some((option) => option.value === category)) {
            throw Park.error('CONFIG', '分类无效');
          }
        }
        const params = { page, page_size: PAGE_SIZE };
        if (category) params.category_id = category;
        const data = await api(this, 'books', params);
        return pageOf(data, 'books', page);
      }
      throw Park.error('CONFIG', '未知列表');
    },
    async search(request) {
      const page = Math.max(1, Math.floor(Number(request.page) || 1));
      const keyword = String(request.keyword || '').trim();
      const data = await api(this, 'search', {
        q: keyword,
        page,
        page_size: PAGE_SIZE,
      });
      return pageOf(data, 'items', page);
    },
    // 原站分享链接使用 book_no，书库与目录接口使用内部 id。
    async resolveLink(value) {
      const book = await api(this, 'books/by-no/' + bookId(value));
      return bookId(book.id);
    },
    async detail(value) {
      const id = bookId(value);
      const [book, rawChapters] = await Promise.all([
        api(this, 'books/' + id),
        api(this, 'books/' + id + '/chapters'),
      ]);
      if (
        !book ||
        typeof book !== 'object' ||
        String(book.id ?? '') !== id
      ) {
        throw Park.error('PARSE', '站点响应格式无效');
      }
      const title = clean(book.title);
      if (!title) throw Park.error('PARSE', '作品数据无效');
      if (!Array.isArray(rawChapters)) {
        throw Park.error('PARSE', '站点响应格式无效');
      }
      const chapters = [];
      const seen = new Set();
      for (const chapter of rawChapters) {
        if (!chapter || typeof chapter !== 'object') {
          throw Park.error('PARSE', '站点响应格式无效');
        }
        const chapterId = String(chapter.chapter_no ?? '').trim();
        if (!ID_RE.test(chapterId)) {
          throw Park.error('PARSE', '站点响应格式无效');
        }
        if (seen.has(chapterId)) continue;
        seen.add(chapterId);
        const chapterTitle =
          clean(chapter.display_title || chapter.title) ||
          clean(String(chapter.chapter_number ?? chapterId));
        chapters.push({ id: chapterId, title: chapterTitle });
      }
      if (Number(book.chapter_count) > 0 && !chapters.length) {
        throw Park.error('PARSE', '小说目录为空');
      }
      const tags = tagNames(book);
      return {
        id,
        title,
        cover: coverUrl(book.cover_url),
        url: HOME + '/books/' + bookId(book.book_no),
        language: 'zh',
        mediaKind: 'novel',
        authors: authorNames(book),
        uploaded: clean(book.updated_at || book.created_at),
        description: summary(book.synopsis),
        tags: tags.length
          ? [
              {
                namespace: 'tag',
                label: '标签',
                tags: tags.map((name) => ({ name })),
              },
            ]
          : [],
        chapters: chapters.length ? chapters : null,
      };
    },
    async textChapter(id, chapterId) {
      bookId(id);
      const number = String(chapterId ?? '');
      if (!ID_RE.test(number)) throw Park.error('NOT_FOUND', '章节编号无效');
      // 仅阅读页需要原站脚本渲染；重复导航会重新加载，不能用于轮询正文。
      const url = HOME + '/read/' + number;
      const response = await this.http.get(url, { mode: 'browser', document: true });
      this.http.ensureOk(response);
      const doc = Park.html.parse(response.body);
      const body = doc.body;
      if (!body) throw Park.error('PARSE', '站点响应格式无效');
      const hidden = 'script,style,noscript,template,[hidden],[aria-hidden="true"],dialog:not([open]),.hidden';
      for (const node of body.querySelectorAll(hidden)) node.remove();
      for (const node of body.querySelectorAll('[style]')) {
        if (/(?:^|;)\s*(?:display\s*:\s*none|visibility\s*:\s*hidden)\s*(?:!important\s*)?(?:;|$)/i.test(node.getAttribute('style'))) node.remove();
      }
      // 年龄确认不是账号登录。只检查确认控件和弹窗，不匹配小说里的同名语句。
      for (const node of body.querySelectorAll('button,[role="button"],label,a,dialog,[role="dialog"],[aria-modal="true"]')) {
        if (/我已年[满滿]/.test(Park.html.text(node))) {
          throw Park.error('CONFIRM_REQUIRED', '请在站点页面完成年龄确认后重试', { url });
        }
      }
      const title = Park.html.text(body.querySelector('h1'));
      const excluded = 'nav,aside,footer,header,h1,[class*="comment"],[id*="comment"],[class*="recommend"]';
      for (const node of body.querySelectorAll(excluded)) node.remove();
      const text = Park.html.text(body);
      if (/本章需解锁|解锁本章|购买本章/.test(text)) {
        throw Park.error('BLOCKED', '访问受限，请在原站检查权限');
      }
      if (/请先登录后阅读|登录后可阅读/.test(text)) {
        throw Park.error('LOGIN_REQUIRED', '小说正文需要账号或站点权限');
      }
      if (response.url !== url) throw Park.error('PARSE', '站点响应格式无效');
      if (/正在加载章节/.test(text)) throw Park.error('TIMEOUT', '章节正文尚未加载，请重试');
      if (/加载章节失败|章节加载失败/.test(text)) throw Park.error('PARSE', '小说正文为空或受限');

      for (const node of body.querySelectorAll('dialog,[role="dialog"],[aria-modal="true"]')) node.remove();
      // 优先使用明确的正文区；普通容器须直接承载段落，不按整页文本长度选外层布局。
      const prose = 'article,pre,.prose,[class*="chapter-content"],[class*="reader-content"]';
      let paragraphs = [];
      let best = 0;
      for (const node of body.querySelectorAll('article,main,section,div,pre')) {
        if (node.querySelector('a[href],button,textarea,input,form,iframe,h2,h3,' + prose)) continue;
        const explicit = node.matches(prose);
        if (!explicit && Array.from(node.children).some(child =>
          child.matches('main,section') || (child.matches('div') && child.querySelector('div,p,br'))
        )) continue;
        const content = Park.html.text(node);
        if (content.length < 100 || !/[。！？…]/.test(content)) continue;
        const lines = Park.html.paragraphs(node);
        if (!lines.length || (!explicit && lines.filter(line => line.length > 5).length < 3)) continue;
        if (content.length > best) {
          paragraphs = lines;
          best = content.length;
        }
      }
      if (!paragraphs.length) throw Park.error('PARSE', '小说正文为空或受限');
      return { title, paragraphs };
    },
  });
})();
