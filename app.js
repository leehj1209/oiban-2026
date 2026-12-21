/* ============================================================
   2026년 버들초 오이반 — 졸업생 안부방 app.js

   · 설정은 config.js 에서 읽어요.
   · SUPABASE_URL 이 비어 있으면 자동으로 '미리보기 모드'(localStorage)
   · SUPABASE_URL + SUPABASE_ANON_KEY 를 채우면 '온라인 공유 모드'(Supabase REST)
   · 사용자가 쓴 글자는 모두 textContent 로만 그려서 XSS 를 막아요.
   ============================================================ */
(function () {
  "use strict";

  /* ──────────────────────────────────────────────────────────
     1. 설정과 기본값
     ────────────────────────────────────────────────────────── */
  const DEFAULTS = {
    SITE_TITLE: "2026년 버들초 오이반",
    TEACHER_NAME: "이화정 선생님",
    GREETING_TITLE: "오이반 친구들에게",
    GREETING:
      "우리 오이반 6학년 친구들, 졸업을 진심으로 축하해요! 🎓\n\n" +
      "버들초에서 함께 웃고 떠들던 날들이 벌써 그리워요. 앞으로 살면서 새로운 친구와 선생님을 만나며 하루하루 자라 가겠지요.\n\n" +
      "기쁜 날도, 지치는 날도 언제든 이곳에 들러 한 줄 안부를 남겨요. 선생님은 늘 이 방에 들어와 여러분의 소식을 읽고 기다릴게요. 🌱",
    // 미리보기(로컬) 모드에서만 쓰는 해시값이에요. 온라인 모드에서는 Supabase RPC가 확인해요.
    // (평문 비밀번호는 소스 코드 어디에도 저장하지 않아요.)
    LOCAL_ENTRY_HASH: "95x91q",
    LOCAL_TEACHER_HASH: "v9hvuc",
    TAGS: ["안부", "일상·학교", "만남 제안", "응원·감사"],
    DEFAULT_TAG: "안부",
    SUPABASE_URL: "",
    SUPABASE_ANON_KEY: "",
    POLL_INTERVAL_MS: 15000
  };

  const CFG = Object.assign({}, DEFAULTS, window.CLASS_CONFIG || {});
  const TAGS = (Array.isArray(CFG.TAGS) && CFG.TAGS.length ? CFG.TAGS : DEFAULTS.TAGS)
    .map(function (t) { return String(t).trim(); })
    .filter(Boolean);
  if (TAGS.length === 0) TAGS.push(...DEFAULTS.TAGS);

  const SUPABASE_URL = String(CFG.SUPABASE_URL || "").trim().replace(/\/+$/, "");
  const SUPABASE_KEY = String(CFG.SUPABASE_ANON_KEY || "").trim();
  const ONLINE = /^https?:\/\//i.test(SUPABASE_URL) && SUPABASE_KEY.length > 0;
  const MODE = ONLINE ? "online" : "local";
  if (SUPABASE_URL && !ONLINE) {
    console.warn("[오이반] SUPABASE_URL 은 있지만 SUPABASE_ANON_KEY 가 비어 있어 미리보기 모드로 동작합니다.");
  }

  const LIMITS = { author: 20, content: 500, comment: 300, tag: 20 };
  const ALL_TAG = "전체";
  const ALL_STAGE = "전체";
  const STAGES = ["중학교", "고등학교", "성인"];

  // 사진 첨부 제한 — supabase-setup.sql의 posts_images_data_check(최대 4장)·
  //  _valid_images_data(장당 450,000자 이하)와 맞춰요.
  //  예전 1장 글(image_data) 호환은 legacyMaxDataLength(60만 자)까지 허용해요.
  const IMAGE_LIMITS = {
    maxCount: 4,                 // 한 글에 최대 4장
    maxSide: 960,                // 가로·세로 최대 960px
    quality: 0.78,               // JPEG 품질 0.78에서 시작
    maxDataLength: 450000,       // 새 사진 1장당 data URL 최대 길이(≈ 원본 JPEG 330KB, 400KB 이하)
    legacyMaxDataLength: 600000, // 예전 image_data 컬럼 호환용 최대 길이
    maxSourceBytes: 25 * 1024 * 1024  // 25MB보다 큰 원본은 받지 않아요
  };
  // data URL은 반드시 이 형식(이미지 + base64)만 img.src에 넣어요. (XSS 방지)
  const SAFE_IMAGE_RE = /^data:image\/(jpeg|png|webp|gif);base64,[A-Za-z0-9+/]+={0,2}$/;

  /* ──────────────────────────────────────────────────────────
     2. 저장소(localStorage) 도우미
     ────────────────────────────────────────────────────────── */
  const STORAGE_PREFIX = "oiban2026:";
  const K = {
    entered: STORAGE_PREFIX + "entered-hash",
    roomCode: STORAGE_PREFIX + "room-code",
    teacher: STORAGE_PREFIX + "teacher-mode",
    teacherCode: STORAGE_PREFIX + "teacher-code",
    posts: STORAGE_PREFIX + "posts",
    comments: STORAGE_PREFIX + "comments",
    liked: STORAGE_PREFIX + "liked",
    name: STORAGE_PREFIX + "student-name",
    sampleVersion: STORAGE_PREFIX + "sample-version"
  };

  const storage = {
    get: function (key, fallback) {
      try {
        const raw = window.localStorage.getItem(key);
        return raw === null ? fallback : JSON.parse(raw);
      } catch (err) {
        return fallback;
      }
    },
    set: function (key, value) {
      try {
        window.localStorage.setItem(key, JSON.stringify(value));
        return true;
      } catch (err) {
        return false;
      }
    },
    remove: function (key) {
      try { window.localStorage.removeItem(key); } catch (err) { /* 무시 */ }
    }
  };

  // 비밀번호를 그대로 저장하지 않고 짧은 해시로 바꿔 둬요. (미리보기 모드의 해시 비교·입장 기억용)
  function hashText(text) {
    let h = 5381;
    for (let i = 0; i < text.length; i++) {
      h = ((h << 5) + h + text.charCodeAt(i)) >>> 0;
    }
    return h.toString(36);
  }

  // 미리보기(로컬) 모드에서만 쓰는 해시 비교예요. 온라인 모드에서는 서버 RPC가 확인해요.
  const LOCAL_ENTRY_HASH = String(CFG.LOCAL_ENTRY_HASH || DEFAULTS.LOCAL_ENTRY_HASH);
  const LOCAL_TEACHER_HASH = String(CFG.LOCAL_TEACHER_HASH || DEFAULTS.LOCAL_TEACHER_HASH);
  const LOCAL_ENTERED_MARK = hashText("oiban-gate:ok");

  function isLocalRoomCode(code) {
    return hashText("oiban-demo-entry:" + String(code || "")) === LOCAL_ENTRY_HASH;
  }
  function isLocalTeacherCode(code) {
    return hashText("oiban-demo-teacher:" + String(code || "")) === LOCAL_TEACHER_HASH;
  }

  function makeId() {
    if (window.crypto && typeof window.crypto.randomUUID === "function") {
      return window.crypto.randomUUID();
    }
    return "id-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 10);
  }

  /* ──────────────────────────────────────────────────────────
     3. 미리보기 모드 샘플 데이터
     ────────────────────────────────────────────────────────── */
  // 미리보기 샘플: 중학교 2개 + 고등학교 1개 + 성인 1개 (시기별 탭을 바로 확인할 수 있게 날짜와 시기를 고정했어요)
  const SAMPLE_POSTS = [
    {
      author: "민준",
      stage: "중학교",
      tag: "일상·학교",
      hearts: 5,
      createdAt: "2027-04-30T19:05:00+09:00",
      content:
        "선생님 안녕하세요! 중학교에 입학하고 첫 시험을 봤어요. 수학이 조금 어렵지만 새 친구들이랑 같이 공부하면서 적응 중이에요. 오이반 친구들도 다 잘 지내고 있죠?",
      comments: [
        {
          author: "이화정 선생님",
          is_teacher: true,
          createdAt: "2027-04-30T21:40:00+09:00",
          content: "민준아, 첫 시험 치르느라 고생 많았어! 어려워도 친구들과 같이 공부하는 모습이 기특해요. 너무 무리하지 말고 밥도 꼭 챙겨 먹어. 🌱"
        },
        {
          author: "서연",
          is_teacher: false,
          createdAt: "2027-04-30T22:15:00+09:00",
          content: "민준아 우리 반에서 제일 먼저 안부 남겼네 ㅋㅋ 반가워!"
        }
      ]
    },
    {
      author: "서연",
      stage: "중학교",
      tag: "안부",
      hearts: 4,
      createdAt: "2027-11-08T18:30:00+09:00",
      content:
        "요즘 학교 끝나고 발레반에 다니고 있어요! 처음엔 다리가 아팠는데 이제는 재미있어요. 선생님은 요즘 어떻게 지내세요?",
      comments: [
        {
          author: "이화정 선생님",
          is_teacher: true,
          createdAt: "2027-11-08T20:05:00+09:00",
          content: "서연아, 발레에 도전하다니 멋지다! 😊 선생님은 아이들과 바쁘게 지내고 있어. 발레 공연하게 되면 꼭 알려 줘!"
        }
      ]
    },
    {
      author: "준호",
      stage: "고등학교",
      tag: "일상·학교",
      hearts: 6,
      createdAt: "2030-05-20T20:10:00+09:00",
      content:
        "고등학교에 진학해서 첫 중간고사를 앞두고 있어요. 중학교 때 선생님이 해 주신 ‘하루하루 차근차근’이라는 말 덕분에 지금도 마음을 다잡고 있어요. 다들 잘 지내고 있지요?",
      comments: [
        {
          author: "이화정 선생님",
          is_teacher: true,
          createdAt: "2030-05-21T08:30:00+09:00",
          content: "준호야, 그 말을 아직 기억해 주다니 선생님이 더 감동이야! 벅차오르는 시기일 텐데, 오늘도 한 걸음씩만 가면 돼. 응원할게. 🌱"
        }
      ]
    },
    {
      author: "지우",
      stage: "성인",
      tag: "응원·감사",
      hearts: 7,
      createdAt: "2036-03-12T08:20:00+09:00",
      content:
        "스무 살을 훌쩍 넘어 이제는 어엿한 사회인이 되었어요. 첫 출근길에 선생님 얼굴이 떠올라서 이렇게 안부를 남겨요. 오이반 친구들 모두 각자의 자리에서 빛나고 있을 거예요!",
      comments: [
        {
          author: "이화정 선생님",
          is_teacher: true,
          createdAt: "2036-03-12T12:10:00+09:00",
          content: "지우야, 이렇게 다 자란 제자에게 안부를 받으니 세월이 참 빠르게 느껴져요. 첫 출근길에 선생님을 떠올렸다니 얼마나 고마운지 몰라요. 지우의 앞날을 늘 응원해! ✨"
        }
      ]
    }
  ];

  // 내장 샘플 데이터 버전 — 샘플 글 구성을 바꿀 때 숫자를 올리면 미리보기 샘플만 새로 채워요.
  const SAMPLE_VERSION = 4;

  function isSampleId(id) {
    return typeof id === "string" && id.indexOf("sample-") === 0;
  }

  function seedLocal() {
    const existingPosts = storage.get(K.posts, null);
    const storedVersion = storage.get(K.sampleVersion, 0);
    if (existingPosts !== null && storedVersion === SAMPLE_VERSION) return;

    // 사용자가 쓴 글·댓글은 그대로 두고, 내장 샘플 글만 최신 구성으로 바꿔요.
    const posts = (Array.isArray(existingPosts) ? existingPosts : []).filter(function (p) {
      return p && !isSampleId(p.id);
    });
    const existingComments = storage.get(K.comments, []);
    const comments = (Array.isArray(existingComments) ? existingComments : []).filter(function (c) {
      return c && !isSampleId(c.id);
    });

    SAMPLE_POSTS.forEach(function (sample, i) {
      const postId = "sample-" + (i + 1);
      posts.push({
        id: postId,
        author: sample.author,
        stage: sample.stage,
        tag: sample.tag,
        content: sample.content,
        hearts: sample.hearts,
        is_teacher: false,
        created_at: sample.createdAt
      });
      (sample.comments || []).forEach(function (c, j) {
        comments.push({
          id: "sample-c-" + (i + 1) + "-" + (j + 1),
          post_id: postId,
          author: c.author,
          content: c.content,
          is_teacher: !!c.is_teacher,
          created_at: c.createdAt
        });
      });
    });
    storage.set(K.posts, posts);
    storage.set(K.comments, comments);
    storage.set(K.sampleVersion, SAMPLE_VERSION);
  }

  /* ──────────────────────────────────────────────────────────
     4. 데이터 계층 — 로컬(localStorage) / 온라인(Supabase REST)
     ────────────────────────────────────────────────────────── */
  const localApi = {
    fetchAll: async function () {
      seedLocal();
      const posts = storage.get(K.posts, []);
      const comments = storage.get(K.comments, []);
      return {
        posts: (Array.isArray(posts) ? posts : []).slice().sort(function (a, b) {
          return new Date(b.created_at) - new Date(a.created_at);
        }),
        comments: (Array.isArray(comments) ? comments : []).slice().sort(function (a, b) {
          return new Date(a.created_at) - new Date(b.created_at);
        })
      };
    },
    verifyRoom: async function (code) {
      return isLocalRoomCode(code);
    },
    verifyTeacher: async function (roomCode, teacherCode) {
      // 미리보기 모드는 이미 입장 게이트를 지난 브라우저 안에서만 쓰여요.
      // (새로고침 후에는 입장 코드를 기억하지 않으므로 선생님 해시만 확인해요.)
      return isLocalTeacherCode(teacherCode);
    },
    createPost: async function (data) {
      seedLocal();
      const posts = storage.get(K.posts, []);
      const imagesData = normalizePostImagesInput(data.images_data, data.image_data);
      const post = {
        id: makeId(),
        author: data.author,
        stage: normalizeStage(data.stage),
        tag: data.tag,
        content: data.content,
        image_data: imagesData.length ? imagesData[0] : null,
        images_data: imagesData.length ? imagesData : null,
        hearts: 0,
        is_teacher: !!data.is_teacher,
        created_at: new Date().toISOString()
      };
      posts.push(post);
      if (!storage.set(K.posts, posts)) {
        // 기기 저장 공간(localStorage)이 가득 찼어요.
        const err = new Error("저장 공간이 부족해요");
        err.code = "STORAGE_FULL";
        throw err;
      }
      return post;
    },
    deletePost: async function (id) {
      const posts = storage.get(K.posts, []).filter(function (p) { return p.id !== id; });
      const comments = storage.get(K.comments, []).filter(function (c) { return c.post_id !== id; });
      storage.set(K.posts, posts);
      storage.set(K.comments, comments);
    },
    toggleHeart: async function (id, delta) {
      const posts = storage.get(K.posts, []);
      const post = posts.find(function (p) { return p.id === id; });
      if (post) {
        post.hearts = Math.max(0, (Number(post.hearts) || 0) + (delta >= 0 ? 1 : -1));
        storage.set(K.posts, posts);
        return post.hearts;
      }
      return null;
    },
    addComment: async function (data) {
      const comments = storage.get(K.comments, []);
      const comment = {
        id: makeId(),
        post_id: data.post_id,
        author: data.author,
        content: data.content,
        is_teacher: !!data.is_teacher,
        created_at: new Date().toISOString()
      };
      comments.push(comment);
      storage.set(K.comments, comments);
      return comment;
    },
    deleteComment: async function (id) {
      const comments = storage.get(K.comments, []).filter(function (c) { return c.id !== id; });
      storage.set(K.comments, comments);
    }
  };

  // 온라인 모드: 테이블 직접 접근은 모두 막혀 있고, 아래 RPC 함수로만 읽고 써요.
  //  비밀번호(입장·선생님)는 매 요청마다 함수 인자로 넘겨 서버 데이터베이스가 확인해요.
  const supabaseApi = {
    headers: function (extra) {
      const base = {
        "apikey": SUPABASE_KEY,
        "Authorization": "Bearer " + SUPABASE_KEY,
        "Content-Type": "application/json"
      };
      return Object.assign(base, extra || {});
    },
    rpc: async function (fn, args) {
      const res = await fetch(SUPABASE_URL + "/rest/v1/rpc/" + fn, {
        method: "POST",
        headers: this.headers(),
        body: JSON.stringify(args || {})
      });
      if (!res.ok) {
        let detail = "";
        try { detail = await res.text(); } catch (err) { /* 무시 */ }
        let serverMessage = detail || "";
        try {
          const parsed = JSON.parse(detail);
          serverMessage = parsed.message || parsed.error_description || parsed.error || detail;
        } catch (err) { /* JSON이 아니면 그대로 둬요 */ }
        const error = new Error("Supabase 요청 실패 (" + res.status + ")");
        error.status = res.status;
        error.detail = detail;
        error.serverMessage = String(serverMessage || "");
        if (/INVALID_ROOM_CODE/i.test(error.serverMessage)) error.code = "INVALID_ROOM_CODE";
        else if (/INVALID_TEACHER_CODE/i.test(error.serverMessage)) error.code = "INVALID_TEACHER_CODE";
        else if (/INVALID_IMAGE/i.test(error.serverMessage)) error.code = "INVALID_IMAGE";
        else if (/POST_NOT_FOUND/i.test(error.serverMessage)) error.code = "POST_NOT_FOUND";
        throw error;
      }
      if (res.status === 204) return null;
      const text = await res.text();
      if (!text) return null;
      try { return JSON.parse(text); } catch (err) { return null; }
    },
    verifyRoom: async function (code) {
      const ok = await this.rpc("verify_room_code", { p_room_code: String(code || "") });
      return ok === true;
    },
    verifyTeacher: async function (roomCode, teacherCode) {
      const ok = await this.rpc("verify_teacher_code", {
        p_room_code: String(roomCode || ""),
        p_teacher_code: String(teacherCode || "")
      });
      return ok === true;
    },
    fetchAll: async function () {
      const data = await this.rpc("get_feed", { p_room_code: state.roomCode });
      return {
        posts: data && Array.isArray(data.posts) ? data.posts : [],
        comments: data && Array.isArray(data.comments) ? data.comments : []
      };
    },
    createPost: async function (data) {
      const imagesData = normalizePostImagesInput(data.images_data, data.image_data);
      return await this.rpc("create_post", {
        p_room_code: state.roomCode,
        p_author: data.author,
        p_stage: normalizeStage(data.stage),
        p_tag: data.tag,
        p_content: data.content,
        p_image_data: null,
        p_teacher_code: data.is_teacher ? (state.teacherCode || null) : null,
        p_images_data: imagesData.length ? imagesData : null
      });
    },
    deletePost: async function (id) {
      await this.rpc("delete_post", {
        p_room_code: state.roomCode,
        p_teacher_code: state.teacherCode || "",
        p_post_id: id
      });
    },
    toggleHeart: async function (id, delta) {
      const result = await this.rpc("toggle_heart", {
        p_room_code: state.roomCode,
        p_post_id: id,
        p_delta: delta >= 0 ? 1 : -1
      });
      const n = Number(result);
      return isFinite(n) ? n : null;
    },
    addComment: async function (data) {
      return await this.rpc("create_comment", {
        p_room_code: state.roomCode,
        p_post_id: data.post_id,
        p_author: data.author,
        p_content: data.content,
        p_teacher_code: data.is_teacher ? (state.teacherCode || null) : null
      });
    },
    deleteComment: async function (id) {
      await this.rpc("delete_comment", {
        p_room_code: state.roomCode,
        p_teacher_code: state.teacherCode || "",
        p_comment_id: id
      });
    }
  };

  const api = ONLINE ? supabaseApi : localApi;

  /* ──────────────────────────────────────────────────────────
     5. 상태와 DOM 참조
     ────────────────────────────────────────────────────────── */
  const state = {
    entered: false,
    isTeacher: false,
    roomCode: "",
    teacherCode: "",
    gateBusy: false,
    teacherBusy: false,
    images: [],          // [{ dataUrl, width, height }] — 한 글에 최대 4장
    imageBusy: false,
    loadedOnce: false,
    posts: [],
    comments: [],
    dataSig: "",
    onlineError: null,
    activeTag: ALL_TAG,
    activeStage: ALL_STAGE,
    query: "",
    nameDraft: "",
    drafts: new Map(),       // postId -> 입력 중인 댓글 내용
    likedBusy: new Set(),
    actionBusy: false,
    highlightPostId: null,
    pendingRender: false
  };

  const $ = function (id) { return document.getElementById(id); };
  const els = {
    gate: $("gate"),
    gateForm: $("gate-form"),
    gateCard: document.querySelector("#gate-form"),
    gatePassword: $("gate-password"),
    gateError: $("gate-error"),
    gateSubmit: $("gate-submit"),

    app: $("app"),
    brandTitle: $("brand-title"),
    teacherBtn: $("teacher-btn"),
    teacherBtnLabel: $("teacher-btn-label"),
    teacherBtnLabelShort: $("teacher-btn-label-short"),
    lockBtn: $("lock-btn"),
    teacherBanner: $("teacher-banner"),
    teacherOffBtn: $("teacher-off-btn"),

    greetingTitle: $("greeting-title"),
    greetingBody: $("greeting-body"),
    greetingSign: $("greeting-sign"),
    composer: $("composer"),
    postTeacherNote: $("post-teacher-note"),
    postForm: $("post-form"),
    postAuthor: $("post-author"),
    postAuthorHint: $("post-author-hint"),
    postStage: $("post-stage"),
    postTag: $("post-tag"),
    postContent: $("post-content"),
    postError: $("post-error"),
    postCount: $("post-count"),
    postSubmit: $("post-submit"),
    postImage: $("post-image"),
    imagePickBtn: $("image-pick-btn"),
    imagePreview: $("image-preview"),
    imageCount: $("image-count"),

    searchInput: $("search-input"),
    stageTabs: $("stage-tabs"),
    tagFilters: $("tag-filters"),
    modeNote: $("mode-note"),
    feedCount: $("feed-count"),
    feed: $("feed"),

    emptyState: $("empty-state"),
    emptyTitle: $("empty-title"),
    emptyDesc: $("empty-desc"),
    emptyAction: $("empty-action"),

    footerText: $("footer-text"),

    teacherDialog: $("teacher-dialog"),
    teacherLoginView: $("teacher-login-view"),
    teacherActiveView: $("teacher-active-view"),
    teacherForm: $("teacher-form"),
    teacherPassword: $("teacher-password"),
    teacherError: $("teacher-error"),
    teacherLogoutBtn: $("teacher-logout-btn"),

    confirmDialog: $("confirm-dialog"),
    confirmTitle: $("confirm-title"),
    confirmMessage: $("confirm-message"),
    confirmOk: $("confirm-ok"),

    lightbox: $("lightbox"),
    lightboxInner: $("lightbox-inner"),
    lightboxImg: $("lightbox-img"),
    lightboxClose: $("lightbox-close"),
    lightboxPrev: $("lightbox-prev"),
    lightboxNext: $("lightbox-next"),
    lightboxCounter: $("lightbox-counter"),

    toast: $("toast")
  };

  /* ──────────────────────────────────────────────────────────
     6. 작은 도우미들
     ────────────────────────────────────────────────────────── */
  const ICONS = {
    heart: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"/></svg>',
    trash: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6M14 11v6"/><path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"/></svg>'
  };

  // 신뢰하는 고정 SVG만 넣어요. (사용자 입력은 절대 innerHTML로 넣지 않아요)
  function icon(name) {
    const span = document.createElement("span");
    span.className = "icon";
    span.setAttribute("aria-hidden", "true");
    span.innerHTML = ICONS[name] || "";
    return span;
  }

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  }

  function firstChar(name) {
    const chars = Array.from(String(name || "").trim());
    return chars.length ? chars[0] : "?";
  }

  function toneIndexFor(tag) {
    const idx = TAGS.indexOf(tag);
    if (idx >= 0) return idx % 5;
    let sum = 0;
    const s = String(tag || "");
    for (let i = 0; i < s.length; i++) sum += s.charCodeAt(i);
    return sum % 5;
  }
  function toneForTag(tag) { return toneIndexFor(tag); }

  function formatShortDate(date, now) {
    const y = date.getFullYear() === now.getFullYear() ? "" : date.getFullYear() + ".";
    const m = String(date.getMonth() + 1).padStart(2, "0");
    const d = String(date.getDate()).padStart(2, "0");
    return y + m + "." + d;
  }

  function formatRelativeTime(iso) {
    const date = new Date(iso);
    if (isNaN(date.getTime())) return "";
    const now = new Date();
    const diffMin = Math.floor((now - date) / 60000);
    // 미래 날짜(미리보기 샘플 등)는 상대 시간 대신 날짜로 보여 줘요.
    if (diffMin < 0) return formatShortDate(date, now);
    if (diffMin < 1) return "방금 전";
    if (diffMin < 60) return diffMin + "분 전";
    const diffH = Math.floor(diffMin / 60);
    if (diffH < 24) return diffH + "시간 전";
    const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const dateStart = new Date(date.getFullYear(), date.getMonth(), date.getDate());
    const dayDiff = Math.round((todayStart - dateStart) / 86400000);
    if (dayDiff === 1) return "어제";
    if (dayDiff > 1 && dayDiff < 7) return dayDiff + "일 전";
    return formatShortDate(date, now);
  }

  function formatFullTime(iso) {
    const date = new Date(iso);
    if (isNaN(date.getTime())) return "";
    return date.getFullYear() + "년 " + (date.getMonth() + 1) + "월 " + date.getDate() + "일 " +
      String(date.getHours()).padStart(2, "0") + ":" + String(date.getMinutes()).padStart(2, "0");
  }

  function isLiked(id) {
    const arr = storage.get(K.liked, []);
    return Array.isArray(arr) && arr.indexOf(id) >= 0;
  }
  function setLiked(id, liked) {
    const arr = Array.isArray(storage.get(K.liked, [])) ? storage.get(K.liked, []) : [];
    const next = arr.filter(function (x) { return x !== id; });
    if (liked) next.push(id);
    storage.set(K.liked, next);
  }

  function saveStudentName(name) {
    const clean = String(name || "").trim().slice(0, LIMITS.author);
    if (!clean) return;
    state.nameDraft = clean;
    storage.set(K.name, clean);
    if (!state.isTeacher && !els.postAuthor.value.trim()) {
      els.postAuthor.value = clean;
    }
  }

  function toast(message) {
    els.toast.textContent = message;
    els.toast.hidden = false;
    els.toast.classList.remove("show");
    void els.toast.offsetWidth;
    els.toast.classList.add("show");
    window.clearTimeout(toast._timer);
    toast._timer = window.setTimeout(function () {
      els.toast.classList.remove("show");
      window.setTimeout(function () {
        if (!els.toast.classList.contains("show")) els.toast.hidden = true;
      }, 240);
    }, 2600);
  }

  function closeDialog(dialog) {
    if (dialog && dialog.open) dialog.close();
  }

  /* ──────────────────────────────────────────────────────────
     7. 설정 반영 · 초기 화면 구성
     ────────────────────────────────────────────────────────── */
  function applyConfig() {
    document.title = CFG.SITE_TITLE;
    els.brandTitle.textContent = CFG.SITE_TITLE;
    const gateTitle = $("gate-title");
    if (gateTitle) gateTitle.textContent = CFG.SITE_TITLE;

    els.greetingTitle.textContent = CFG.GREETING_TITLE;
    els.greetingBody.textContent = CFG.GREETING;
    els.greetingSign.textContent = "— " + CFG.TEACHER_NAME;

    els.footerText.textContent = CFG.SITE_TITLE + " · 졸업생과 선생님이 함께하는 작은 안부방";
    els.teacherBtnLabel.textContent = "선생님 로그인";
    els.teacherBtnLabelShort.textContent = "선생님";
  }

  function buildStageSelect() {
    els.postStage.replaceChildren();
    STAGES.forEach(function (stage) {
      const opt = document.createElement("option");
      opt.value = stage;
      opt.textContent = stage;
      els.postStage.appendChild(opt);
    });
    els.postStage.value = defaultStageNow();
  }

  function buildTagSelect() {
    els.postTag.replaceChildren();
    TAGS.forEach(function (tag) {
      const opt = document.createElement("option");
      opt.value = tag;
      opt.textContent = tag;
      els.postTag.appendChild(opt);
    });
    els.postTag.value = TAGS.indexOf(CFG.DEFAULT_TAG) >= 0 ? CFG.DEFAULT_TAG : TAGS[0];
  }

  function buildFilters() {
    els.tagFilters.replaceChildren();

    const allBtn = el("button", "filter-chip tone-all", ALL_TAG);
    allBtn.type = "button";
    allBtn.dataset.tag = ALL_TAG;
    allBtn.addEventListener("click", function () { setActiveTag(ALL_TAG); });
    els.tagFilters.appendChild(allBtn);

    TAGS.forEach(function (tag) {
      const btn = el("button", "filter-chip tone-" + toneForTag(tag), tag);
      btn.type = "button";
      btn.dataset.tag = tag;
      btn.addEventListener("click", function () { setActiveTag(tag); });
      els.tagFilters.appendChild(btn);
    });

    syncFilterChips();
  }

  function syncFilterChips() {
    Array.prototype.forEach.call(els.tagFilters.children, function (btn) {
      btn.setAttribute("aria-pressed", btn.dataset.tag === state.activeTag ? "true" : "false");
    });
  }

  function setActiveTag(tag) {
    state.activeTag = tag;
    syncFilterChips();
    renderFeed();
  }

  // 시기: 2026~2029년은 중학교, 2030~2032년은 고등학교, 2033년 이후는 성인
  function stageForYear(year) {
    if (year >= 2033) return "성인";
    if (year >= 2030) return "고등학교";
    return "중학교";
  }

  function defaultStageNow() {
    return stageForYear(new Date().getFullYear());
  }

  function normalizeStage(stage, fallbackDate) {
    const value = String(stage || "").trim();
    if (STAGES.indexOf(value) >= 0) return value;
    if (fallbackDate) {
      const date = new Date(fallbackDate);
      if (!isNaN(date.getTime())) return stageForYear(date.getFullYear());
    }
    return STAGES[0];
  }

  function postStage(post) {
    if (!post) return STAGES[0];
    return normalizeStage(post.stage, post.created_at);
  }

  function getStageCounts() {
    const counts = new Map();
    STAGES.forEach(function (stage) { counts.set(stage, 0); });
    state.posts.forEach(function (post) {
      const stage = postStage(post);
      counts.set(stage, (counts.get(stage) || 0) + 1);
    });
    return counts;
  }

  let stageTabsSig = null;

  // 시기 탭은 항상 전체 · 중학교 · 고등학교 · 성인 4개를 보여 주고, 각 탭에 글 개수를 표시해요.
  function refreshStageTabs() {
    const counts = getStageCounts();
    const sig = STAGES.map(function (stage) { return stage + ":" + (counts.get(stage) || 0); }).join(",") +
      "|" + state.posts.length;
    if (sig !== stageTabsSig) {
      stageTabsSig = sig;
      els.stageTabs.replaceChildren();

      const tabs = [{ value: ALL_STAGE, label: ALL_STAGE, count: state.posts.length }];
      STAGES.forEach(function (stage) {
        tabs.push({ value: stage, label: stage, count: counts.get(stage) || 0 });
      });
      tabs.forEach(function (tab) {
        const btn = el("button", "stage-tab");
        btn.type = "button";
        btn.dataset.stage = tab.value;
        btn.setAttribute("aria-pressed", "false");
        btn.appendChild(el("span", "stage-tab-label", tab.label));
        btn.appendChild(el("span", "stage-tab-count", tab.count));
        btn.addEventListener("click", function () {
          setActiveStage(tab.value);
        });
        els.stageTabs.appendChild(btn);
      });
    }

    els.stageTabs.hidden = false;
    syncStageTabs();
  }

  function syncStageTabs() {
    Array.prototype.forEach.call(els.stageTabs.children, function (btn) {
      btn.setAttribute("aria-pressed", btn.dataset.stage === state.activeStage ? "true" : "false");
    });
  }

  function setActiveStage(stage) {
    state.activeStage = STAGES.indexOf(stage) >= 0 ? stage : ALL_STAGE;
    syncStageTabs();
    renderFeed();
  }

  function isFiltered() {
    return state.activeTag !== ALL_TAG || state.activeStage !== ALL_STAGE || state.query.trim() !== "";
  }

  function resetFilters() {
    state.activeTag = ALL_TAG;
    state.activeStage = ALL_STAGE;
    state.query = "";
    els.searchInput.value = "";
    syncFilterChips();
    syncStageTabs();
    renderFeed();
  }

  /* ──────────────────────────────────────────────────────────
     8. 입장 게이트 · 잠금
     ────────────────────────────────────────────────────────── */
  function showGate() {
    els.app.hidden = true;
    els.gate.hidden = false;
    document.body.classList.add("gate-open");
    els.gatePassword.value = "";
    els.gatePassword.type = "password";
    els.gateError.hidden = true;
    els.gateError.textContent = "";
    window.setTimeout(function () { els.gatePassword.focus(); }, 80);
  }

  function showGateError(message) {
    els.gateError.textContent = message;
    els.gateError.hidden = false;
    els.gateCard.classList.remove("shake");
    void els.gateCard.offsetWidth;
    els.gateCard.classList.add("shake");
  }

  async function handleGateSubmit(event) {
    event.preventDefault();
    const value = els.gatePassword.value.trim();
    if (value.length === 0) {
      showGateError("비밀번호를 입력해 주세요.");
      els.gatePassword.focus();
      return;
    }
    if (state.gateBusy) return;
    state.gateBusy = true;
    els.gateSubmit.disabled = true;
    els.gateSubmit.textContent = "확인 중…";
    try {
      // 온라인 모드는 Supabase RPC가, 미리보기 모드는 해시 비교가 확인해요.
      const ok = await api.verifyRoom(value);
      if (ok) {
        state.roomCode = value;
        if (MODE === "online") storage.set(K.roomCode, value);
        else storage.set(K.entered, LOCAL_ENTERED_MARK);
        els.gateError.hidden = true;
        enterApp();
      } else {
        showGateError("비밀번호가 맞지 않아요. 다시 한 번 확인해 주세요.");
        els.gatePassword.select();
      }
    } catch (err) {
      console.warn("[오이반] 입장 확인 실패:", err);
      showGateError("지금은 확인할 수 없어요. 인터넷 연결을 확인하고 잠시 후 다시 시도해 주세요.");
    } finally {
      state.gateBusy = false;
      els.gateSubmit.disabled = false;
      els.gateSubmit.textContent = "안부방 들어가기";
    }
  }

  function enterApp() {
    els.gate.hidden = true;
    els.app.hidden = false;
    document.body.classList.remove("gate-open");
    state.entered = true;

    state.nameDraft = typeof storage.get(K.name, "") === "string" ? storage.get(K.name, "") : "";
    state.isTeacher = false;
    state.teacherCode = "";

    if (MODE === "local") {
      state.isTeacher = storage.get(K.teacher, false) === true;
      applyTeacherUI();
      seedLocal();
    } else {
      applyTeacherUI();
      restoreTeacherMode();
      renderLoading();
    }
    refreshStageTabs();
    loadData({ force: true });
    startTimers();
  }

  // 온라인 모드에서 새로고침 후에도 선생님 모드를 이어 가려면 서버에 한 번 더 확인해요.
  async function restoreTeacherMode() {
    const saved = storage.get(K.teacherCode, "");
    if (typeof saved !== "string" || saved.length === 0) return;
    try {
      const ok = await api.verifyTeacher(state.roomCode, saved);
      if (ok && state.entered) {
        state.teacherCode = saved;
        state.isTeacher = true;
        storage.set(K.teacher, true);
        applyTeacherUI();
        if (state.loadedOnce) renderFeed();
      } else if (!ok) {
        storage.remove(K.teacherCode);
        storage.remove(K.teacher);
      }
    } catch (err) {
      console.warn("[오이반] 선생님 모드 복원 실패:", err);
    }
  }

  function lockApp() {
    stopTimers();
    closeDialog(els.teacherDialog);
    closeDialog(els.confirmDialog);
    closeLightbox();
    state.entered = false;
    state.isTeacher = false;
    state.roomCode = "";
    state.teacherCode = "";
    state.loadedOnce = false;
    state.posts = [];
    state.comments = [];
    state.dataSig = "";
    state.onlineError = null;
    state.activeTag = ALL_TAG;
    state.activeStage = ALL_STAGE;
    state.query = "";
    state.drafts.clear();
    state.pendingRender = false;
    state.highlightPostId = null;
    clearPostImage();
    storage.remove(K.entered);
    storage.remove(K.roomCode);
    storage.remove(K.teacher);
    storage.remove(K.teacherCode);
    els.searchInput.value = "";
    els.feed.replaceChildren();
    els.emptyState.hidden = true;
    els.stageTabs.replaceChildren();
    els.stageTabs.hidden = true;
    stageTabsSig = null;
    syncFilterChips();
    syncStageTabs();
    showGate();
  }

  /* ──────────────────────────────────────────────────────────
     9. 선생님 모드
     ────────────────────────────────────────────────────────── */
  function applyTeacherUI() {
    els.teacherBanner.hidden = !state.isTeacher;
    els.teacherBtn.classList.toggle("is-active", state.isTeacher);
    els.teacherBtnLabel.textContent = state.isTeacher ? "선생님 모드" : "선생님 로그인";
    els.teacherBtnLabelShort.textContent = state.isTeacher ? "선생님 모드" : "선생님";
    els.teacherBtn.setAttribute("aria-label", state.isTeacher ? "선생님 모드 설정" : "선생님 로그인");

    if (state.isTeacher) {
      els.postAuthor.value = CFG.TEACHER_NAME;
      els.postAuthor.disabled = true;
      els.postTeacherNote.hidden = false;
      if (els.postAuthorHint) els.postAuthorHint.hidden = true;
    } else {
      els.postAuthor.disabled = false;
      els.postAuthor.value = state.nameDraft || "";
      els.postTeacherNote.hidden = true;
      if (els.postAuthorHint) els.postAuthorHint.hidden = false;
    }

    syncTeacherDialog();
  }

  function syncTeacherDialog() {
    els.teacherLoginView.hidden = state.isTeacher;
    els.teacherActiveView.hidden = !state.isTeacher;
  }

  function openTeacherDialog() {
    syncTeacherDialog();
    els.teacherError.hidden = true;
    els.teacherError.textContent = "";
    els.teacherPassword.value = "";

    if (typeof els.teacherDialog.showModal === "function") {
      if (!els.teacherDialog.open) els.teacherDialog.showModal();
    } else if (!state.isTeacher) {
      // 아주 오래된 브라우저용 간단한 대체 경로
      const input = window.prompt("선생님 관리 비밀번호를 입력해 주세요.");
      if (input !== null && input.trim().length > 0) {
        const value = input.trim();
        api.verifyTeacher(state.roomCode, value).then(function (ok) {
          if (ok) {
            state.teacherCode = value;
            setTeacherMode(true);
            toast("선생님 모드가 켜졌어요 🌷");
          } else {
            toast("선생님 비밀번호가 맞지 않아요");
          }
        }).catch(function (err) {
          console.warn("[오이반] 선생님 비밀번호 확인 실패:", err);
          toast("지금은 확인할 수 없어요. 잠시 후 다시 시도해 주세요.");
        });
      }
      return;
    }
    if (!state.isTeacher) {
      window.setTimeout(function () { els.teacherPassword.focus(); }, 60);
    }
  }

  async function handleTeacherSubmit(event) {
    event.preventDefault();
    const value = els.teacherPassword.value.trim();
    if (value.length === 0) {
      els.teacherError.textContent = "비밀번호를 입력해 주세요.";
      els.teacherError.hidden = false;
      els.teacherPassword.focus();
      return;
    }
    if (state.teacherBusy) return;
    state.teacherBusy = true;
    const submitBtn = els.teacherForm.querySelector("button[type=submit]");
    if (submitBtn) submitBtn.disabled = true;
    try {
      const ok = await api.verifyTeacher(state.roomCode, value);
      if (ok) {
        if (!els.postAuthor.disabled) {
          const typed = els.postAuthor.value.trim();
          if (typed) { state.nameDraft = typed; storage.set(K.name, typed); }
        }
        state.teacherCode = value;
        setTeacherMode(true);
        closeDialog(els.teacherDialog);
        toast("선생님 모드가 켜졌어요 🌷");
      } else {
        els.teacherError.textContent = "비밀번호가 맞지 않아요. 다시 확인해 주세요.";
        els.teacherError.hidden = false;
        els.teacherPassword.select();
      }
    } catch (err) {
      console.warn("[오이반] 선생님 비밀번호 확인 실패:", err);
      els.teacherError.textContent = "지금은 확인할 수 없어요. 잠시 후 다시 시도해 주세요.";
      els.teacherError.hidden = false;
    } finally {
      state.teacherBusy = false;
      if (submitBtn) submitBtn.disabled = false;
    }
  }

  function setTeacherMode(on) {
    state.isTeacher = !!on;
    if (MODE === "online") {
      if (state.isTeacher && state.teacherCode) storage.set(K.teacherCode, state.teacherCode);
      else storage.remove(K.teacherCode);
      storage.remove(K.teacher);
    } else {
      storage.set(K.teacher, state.isTeacher);
    }
    if (!state.isTeacher) state.teacherCode = "";
    applyTeacherUI();
    if (state.entered) renderFeed();
  }

  function handleTeacherLogout() {
    setTeacherMode(false);
    closeDialog(els.teacherDialog);
    toast("선생님 모드가 꺼졌어요");
  }

  /* ──────────────────────────────────────────────────────────
     10. 확인 다이얼로그
     ────────────────────────────────────────────────────────── */
  function confirmDialog(options) {
    const opts = options || {};
    return new Promise(function (resolve) {
      if (typeof els.confirmDialog.showModal !== "function") {
        resolve(window.confirm(opts.message || "삭제할까요?"));
        return;
      }
      els.confirmTitle.textContent = opts.title || "삭제할까요?";
      els.confirmMessage.textContent = opts.message || "";
      els.confirmOk.textContent = opts.okLabel || "삭제하기";
      els.confirmDialog.returnValue = "cancel";

      function onClose() {
        els.confirmDialog.removeEventListener("close", onClose);
        resolve(els.confirmDialog.returnValue === "ok");
      }
      els.confirmDialog.addEventListener("close", onClose);
      els.confirmDialog.showModal();
    });
  }

  /* ──────────────────────────────────────────────────────────
     11. 데이터 불러오기 · 자동 새로고침
     ────────────────────────────────────────────────────────── */
  let pollTimer = null;
  let clockTimer = null;

  function startTimers() {
    stopTimers();

    // 상대 시간("3분 전") 갱신용: 1분마다
    clockTimer = window.setInterval(function () {
      if (!state.entered) return;
      const active = document.activeElement;
      const typingInFeed = active && els.feed.contains(active) &&
        (active.tagName === "INPUT" || active.tagName === "TEXTAREA");
      if (!typingInFeed && !state.actionBusy) renderFeed();
    }, 60000);

    if (MODE !== "online") return;

    const interval = Math.max(5000, Number(CFG.POLL_INTERVAL_MS) || 15000);
    pollTimer = window.setInterval(function () {
      if (document.visibilityState === "hidden") return;
      if (!state.entered) return;
      if (state.actionBusy || state.likedBusy.size > 0) return;
      loadData({ silent: true });
    }, interval);

    document.addEventListener("visibilitychange", handleVisibility);
    window.addEventListener("focus", handleWindowFocus);
  }

  function stopTimers() {
    if (pollTimer) { window.clearInterval(pollTimer); pollTimer = null; }
    if (clockTimer) { window.clearInterval(clockTimer); clockTimer = null; }
    document.removeEventListener("visibilitychange", handleVisibility);
    window.removeEventListener("focus", handleWindowFocus);
  }

  function handleVisibility() {
    if (document.visibilityState === "visible") refreshSilently();
  }
  function handleWindowFocus() {
    refreshSilently();
  }
  function refreshSilently() {
    if (MODE !== "online" || !state.entered) return;
    if (state.actionBusy || state.likedBusy.size > 0) return;
    loadData({ silent: true });
  }

  async function loadData(options) {
    const opts = options || {};
    try {
      const data = await api.fetchAll();
      const sig = JSON.stringify(data.posts) + "|" + JSON.stringify(data.comments);
      const changed = sig !== state.dataSig;

      state.posts = Array.isArray(data.posts) ? data.posts : [];
      state.comments = Array.isArray(data.comments) ? data.comments : [];
      state.dataSig = sig;
      state.onlineError = null;
      state.loadedOnce = true;

      if (changed || opts.force) {
        const active = document.activeElement;
        const typingInFeed = active && els.feed.contains(active) &&
          (active.tagName === "INPUT" || active.tagName === "TEXTAREA");

        if (typingInFeed && opts.silent && !opts.force) {
          // 댓글을 입력 중일 때 다른 사람의 새 글이 들어와도 입력하던 글자를 지우지 않아요.
          state.pendingRender = true;
          updateFeedMeta();
        } else {
          state.pendingRender = false;
          renderFeed();
        }
      } else {
        updateFeedMeta();
      }
    } catch (err) {
      console.warn("[오이반] 데이터를 불러오지 못했어요:", err);
      if (err && err.code === "INVALID_ROOM_CODE" && state.entered) {
        // 입장 번호가 바뀌었거나 더 이상 유효하지 않아요 → 다시 비밀번호를 받아요.
        lockApp();
        showGateError("입장 비밀번호가 바뀌어 다시 입력이 필요해요.");
        return;
      }
      state.onlineError = err;
      if (!state.loadedOnce) renderLoadError(err);
      updateFeedMeta();
    }
  }

  /* ──────────────────────────────────────────────────────────
     12. 글 목록 그리기
     ────────────────────────────────────────────────────────── */
  function groupComments() {
    const map = new Map();
    state.comments.forEach(function (c) {
      if (!map.has(c.post_id)) map.set(c.post_id, []);
      map.get(c.post_id).push(c);
    });
    map.forEach(function (list) {
      list.sort(function (a, b) { return new Date(a.created_at) - new Date(b.created_at); });
    });
    return map;
  }

  function getVisiblePosts() {
    const q = state.query.trim().toLowerCase();
    const byPost = groupComments();
    return state.posts
      .slice()
      .sort(function (a, b) { return new Date(b.created_at) - new Date(a.created_at); })
      .filter(function (p) { return state.activeTag === ALL_TAG || p.tag === state.activeTag; })
      .filter(function (p) { return state.activeStage === ALL_STAGE || postStage(p) === state.activeStage; })
      .filter(function (p) {
        if (!q) return true;
        const comments = byPost.get(p.id) || [];
        const hay = [p.author || "", p.content || "", p.tag || "", postStage(p)]
          .concat(comments.map(function (c) { return (c.author || "") + " " + (c.content || ""); }))
          .join(" ")
          .toLowerCase();
        return hay.indexOf(q) >= 0;
      });
  }

  function updateEmptyCopy() {
    const filtered = isFiltered();
    if (filtered) {
      els.emptyTitle.textContent = "조건에 맞는 안부가 없어요";
      els.emptyDesc.textContent = "검색어, 시기, 근황 태그를 바꿔서 다시 찾아보세요.";
      els.emptyAction.textContent = "전체 글 보기";
    } else {
      els.emptyTitle.textContent = "아직 첫 안부가 없어요";
      els.emptyDesc.textContent = "먼저 한 줄 남겨 볼까요? 짧아도 괜찮아요.";
      els.emptyAction.textContent = "첫 안부 남기기";
    }
  }

  function renderFeed() {
    if (!state.entered) return;

    refreshStageTabs();

    const active = document.activeElement;
    const focusKey = active && active.dataset ? (active.dataset.focusKey || null) : null;
    const selStart = focusKey && typeof active.selectionStart === "number" ? active.selectionStart : null;

    const posts = getVisiblePosts();
    const byPost = groupComments();

    els.feed.replaceChildren();
    els.emptyState.hidden = posts.length > 0;

    if (posts.length === 0) {
      updateEmptyCopy();
      updateFeedMeta();
      return;
    }

    const frag = document.createDocumentFragment();
    posts.forEach(function (post) {
      frag.appendChild(renderPost(post, byPost.get(post.id) || []));
    });
    els.feed.appendChild(frag);

    // 다시 그리기 전에 입력하던 곳이 있으면 그 자리로 되돌려요.
    if (focusKey) {
      const candidates = els.feed.querySelectorAll("[data-focus-key]");
      for (let i = 0; i < candidates.length; i++) {
        if (candidates[i].dataset.focusKey === focusKey) {
          const target = candidates[i];
          target.focus();
          if (selStart !== null && typeof target.setSelectionRange === "function") {
            try { target.setSelectionRange(selStart, selStart); } catch (err) { /* 무시 */ }
          }
          break;
        }
      }
    }

    if (state.highlightPostId) {
      const wanted = state.highlightPostId;
      const cards = els.feed.querySelectorAll("[data-post-id]");
      for (let i = 0; i < cards.length; i++) {
        if (cards[i].dataset.postId === wanted) {
          cards[i].classList.add("is-new");
          if (typeof cards[i].scrollIntoView === "function") {
            cards[i].scrollIntoView({ behavior: "smooth", block: "center" });
          }
          break;
        }
      }
      state.highlightPostId = null;
    }

    updateFeedMeta();
  }

  function renderPost(post, comments) {
    const article = el("article", "post tone-" + toneForTag(post.tag));
    article.dataset.postId = post.id;

    /* ── 머리글 ── */
    const head = el("header", "post-head");
    const avatar = el("div", "avatar", post.is_teacher ? "🌷" : firstChar(post.author));
    avatar.setAttribute("aria-hidden", "true");

    const who = el("div", "post-who");
    const whoLine = el("div", "who-line");
    whoLine.appendChild(el("span", "author-name", post.author || "이름 없음"));
    if (post.is_teacher) whoLine.appendChild(el("span", "teacher-badge", "선생님"));

    const timeLine = el("div", "time-line");
    const time = el("time", null, formatRelativeTime(post.created_at));
    time.dateTime = post.created_at;
    time.title = formatFullTime(post.created_at);
    timeLine.appendChild(time);

    who.appendChild(whoLine);
    who.appendChild(timeLine);

    const headRight = el("div", "post-head-right");
    const badges = el("div", "post-badges");
    badges.appendChild(el("span", "stage-badge", postStage(post)));
    badges.appendChild(el("span", "tag-badge", post.tag || "안부"));
    headRight.appendChild(badges);

    if (state.isTeacher) {
      const delBtn = el("button", "delete-btn");
      delBtn.type = "button";
      delBtn.setAttribute("aria-label", (post.author || "이 글") + " 님의 글 삭제");
      delBtn.appendChild(icon("trash"));
      delBtn.appendChild(document.createTextNode("삭제"));
      delBtn.addEventListener("click", function () { deletePostFlow(post.id); });
      headRight.appendChild(delBtn);
    }

    head.appendChild(avatar);
    head.appendChild(who);
    head.appendChild(headRight);

    /* ── 본문 ── */
    const content = el("p", "post-content", post.content);
    const imageFigure = renderPostImages(post);

    /* ── 공감 버튼 줄 ── */
    const foot = el("footer", "post-foot");

    const liked = isLiked(post.id);
    const heartBtn = el("button", "heart-btn" + (liked ? " liked" : ""));
    heartBtn.type = "button";
    heartBtn.dataset.heartPost = post.id;
    heartBtn.setAttribute("aria-pressed", liked ? "true" : "false");
    heartBtn.setAttribute("aria-label", liked ? "공감 취소" : "공감하기");
    heartBtn.appendChild(icon("heart"));
    heartBtn.appendChild(el("span", "heart-label", "공감"));
    heartBtn.appendChild(el("span", "heart-count", String(Number(post.hearts) || 0)));
    heartBtn.addEventListener("click", function () { toggleLike(post.id); });
    foot.appendChild(heartBtn);
    foot.appendChild(el("span", "comment-count", comments.length ? "댓글 " + comments.length : "아직 댓글 없음"));

    /* ── 댓글 ── */
    const commentsWrap = el("section", "comments");
    commentsWrap.setAttribute("aria-label", (post.author || "") + " 님의 글 댓글");

    const list = el("ul", "comment-list");
    comments.forEach(function (comment) {
      list.appendChild(renderComment(comment));
    });
    commentsWrap.appendChild(list);
    commentsWrap.appendChild(renderCommentForm(post));

    article.appendChild(head);
    article.appendChild(content);
    if (imageFigure) article.appendChild(imageFigure);
    article.appendChild(foot);
    article.appendChild(commentsWrap);
    return article;
  }

  // 글에 붙은 사진(1~4장): 안전한 data URL 형식일 때만 img.src에 넣어요. (XSS 방지)
  //  1장 → 기존처럼 크게 1장 / 2장 → 2열 나란히 / 3·4장 → 2×2 앨범 그리드
  function renderPostImages(post) {
    const images = getPostImages(post);
    if (images.length === 0) return null;
    const count = images.length;
    const altBase = (post.author || "친구") + " 님이 올린 사진";
    const figure = el("div", count === 1 ? "post-image" : "post-image post-image-album");

    if (count === 1) {
      const btn = el("button", "post-image-btn");
      btn.type = "button";
      btn.setAttribute("aria-label", "사진 크게 보기");
      const img = document.createElement("img");
      img.className = "post-image-img";
      img.alt = altBase;
      img.loading = "lazy";
      img.decoding = "async";
      img.src = images[0];
      btn.appendChild(img);
      btn.addEventListener("click", function () { openLightbox(images, 0, altBase); });
      figure.appendChild(btn);
      return figure;
    }

    const grid = el("div", "post-image-grid count-" + count);
    images.forEach(function (dataUrl, index) {
      const btn = el("button", "post-image-btn post-image-tile");
      btn.type = "button";
      btn.dataset.imageIndex = String(index);
      btn.setAttribute("aria-label", (index + 1) + "번째 사진 크게 보기 (" + (index + 1) + "/" + count + ")");
      const img = document.createElement("img");
      img.className = "post-image-img";
      img.alt = altBase + " " + (index + 1);
      img.loading = "lazy";
      img.decoding = "async";
      img.src = dataUrl;
      btn.appendChild(img);
      btn.addEventListener("click", function () { openLightbox(images, index, altBase); });
      grid.appendChild(btn);
    });
    figure.appendChild(grid);
    return figure;
  }

  function renderComment(comment) {
    const li = el("li", "comment");
    li.dataset.commentId = comment.id;

    const main = el("div", "comment-main");
    const meta = el("div", "comment-meta");
    meta.appendChild(el("span", "comment-author", comment.author || "이름 없음"));
    if (comment.is_teacher) meta.appendChild(el("span", "teacher-badge", "선생님"));

    const time = el("time", "comment-time", formatRelativeTime(comment.created_at));
    time.dateTime = comment.created_at;
    time.title = formatFullTime(comment.created_at);
    meta.appendChild(time);

    main.appendChild(meta);
    main.appendChild(el("p", "comment-content", comment.content));
    li.appendChild(main);

    if (state.isTeacher) {
      const delBtn = el("button", "delete-btn");
      delBtn.type = "button";
      delBtn.setAttribute("aria-label", "댓글 삭제");
      delBtn.appendChild(icon("trash"));
      delBtn.appendChild(document.createTextNode("삭제"));
      delBtn.addEventListener("click", function () { deleteCommentFlow(comment.id); });
      li.appendChild(delBtn);
    }
    return li;
  }

  function renderCommentForm(post) {
    const form = el("form", "comment-form");
    form.noValidate = true;
    form.setAttribute("aria-label", "댓글 남기기");

    if (state.isTeacher) {
      const asTeacher = el("span", "comment-as-teacher", "🌷 선생님");
      asTeacher.title = CFG.TEACHER_NAME + "으로 답글을 남겨요";
      form.appendChild(asTeacher);
    } else {
      const nameInput = el("input", "comment-name");
      nameInput.type = "text";
      nameInput.placeholder = "이름만 입력 (성 제외)";
      nameInput.maxLength = LIMITS.author;
      nameInput.autocomplete = "off";
      nameInput.dataset.focusKey = "cname-" + post.id;
      nameInput.setAttribute("aria-label", "댓글 작성자 이름 (성 빼고 이름만)");
      nameInput.setAttribute("aria-describedby", "comment-hint-" + post.id);
      nameInput.value = state.nameDraft || "";
      nameInput.addEventListener("input", function () {
        state.nameDraft = nameInput.value;
      });
      form.appendChild(nameInput);
    }

    const input = el("input", "comment-input");
    input.type = "text";
    input.placeholder = state.isTeacher ? "따뜻한 답글을 남겨 주세요" : "따뜻한 한마디 남기기";
    input.maxLength = LIMITS.comment;
    input.autocomplete = "off";
    input.dataset.focusKey = "comment-" + post.id;
    input.setAttribute("aria-label", "댓글 내용");
    input.value = state.drafts.get(post.id) || "";
    input.addEventListener("input", function () {
      state.drafts.set(post.id, input.value);
    });
    form.appendChild(input);

    const submitBtn = el("button", "btn btn-primary btn-sm comment-submit", "등록");
    submitBtn.type = "submit";
    form.appendChild(submitBtn);

    if (!state.isTeacher) {
      const hint = el("p", "comment-privacy-hint", "성 빼고 이름만 적어 주세요");
      hint.id = "comment-hint-" + post.id;
      form.appendChild(hint);
    }

    form.addEventListener("submit", function (event) {
      handleCommentSubmit(event, post.id, input, submitBtn);
    });

    return form;
  }

  function renderLoading() {
    els.emptyState.hidden = true;
    const card = el("div", "card loading-card");
    const spinner = el("div", "spinner");
    spinner.setAttribute("aria-hidden", "true");
    card.appendChild(spinner);
    card.appendChild(el("p", "empty-desc", "안부를 불러오는 중이에요…"));
    els.feed.replaceChildren(card);
  }

  function renderLoadError(err) {
    els.emptyState.hidden = true;
    const card = el("div", "card load-error");
    card.appendChild(el("div", "empty-mark", "😥"));
    card.appendChild(el("p", "empty-title", "안부를 불러오지 못했어요"));
    card.appendChild(el("p", "empty-desc", "잠시 후 다시 시도해 주세요. 계속 안 되면 config.js의 Supabase 설정을 확인해 주세요."));
    const retry = el("button", "btn btn-primary btn-sm", "다시 시도");
    retry.type = "button";
    retry.addEventListener("click", function () {
      renderLoading();
      loadData({ force: true });
    });
    card.appendChild(retry);
    if (err && err.status) {
      card.appendChild(el("p", "load-error-detail", "오류 코드: " + err.status));
    }
    els.feed.replaceChildren(card);
  }

  function updateModeNote() {
    const note = els.modeNote;
    note.classList.remove("mode-local", "mode-online", "mode-error");
    if (MODE === "local") {
      note.classList.add("mode-local");
      note.textContent = "🧪 미리보기 모드 · 이 기기에만 저장돼요";
      note.title = "config.js에 Supabase 주소와 키를 넣으면 친구들과 함께 나눌 수 있어요.";
    } else if (state.onlineError) {
      note.classList.add("mode-error");
      note.textContent = "⚠️ 연결이 불안정해요 · 다시 시도할게요";
      note.title = "";
    } else {
      note.classList.add("mode-online");
      note.textContent = "☁️ 온라인 공유 중 · 친구들과 함께 봐요";
      note.title = "";
    }
  }

  function updateFeedMeta() {
    updateModeNote();
    if (state.onlineError && !state.loadedOnce) {
      els.feedCount.textContent = "";
      return;
    }
    const visible = getVisiblePosts().length;
    const total = state.posts.length;
    const filtered = isFiltered();
    els.feedCount.textContent = filtered
      ? "찾은 글 " + visible + "개 / 전체 " + total + "개"
      : "글 " + total + "개";
  }

  /* ──────────────────────────────────────────────────────────
     13. 글쓰기
     ────────────────────────────────────────────────────────── */
  function setPostError(message) {
    if (message) {
      els.postError.textContent = message;
      els.postError.hidden = false;
    } else {
      els.postError.textContent = "";
      els.postError.hidden = true;
    }
  }

  function updatePostCounter() {
    const len = els.postContent.value.length;
    els.postCount.textContent = len + " / " + LIMITS.content;
    els.postCount.classList.toggle("near-limit", len > LIMITS.content - 50);
  }

  /* ── 사진 첨부 도우미 (로컬·온라인 공통) ── */
  // limit 을 넘기지 않으면 예전 1장(image_data) 호환을 위해 60만 자까지 허용해요.
  function isSafeImageData(value, limit) {
    const maxLength = typeof limit === "number" ? limit : IMAGE_LIMITS.legacyMaxDataLength;
    return typeof value === "string" &&
      value.length > 22 &&
      value.length <= maxLength &&
      SAFE_IMAGE_RE.test(value);
  }

  // 새로 올리는 사진 1장 제한(450,000자 이하 · 데이터 URL 형식)
  function isSafeNewImageData(value) {
    return isSafeImageData(value, IMAGE_LIMITS.maxDataLength);
  }

  // 올리기 전 사진 목록 정리: 배열이면 최대 4장까지,
  // 예전 형식(image_data 1장)만 있으면 1장짜리 배열로 바꿔요.
  function normalizePostImagesInput(images, legacyImage) {
    if (Array.isArray(images)) {
      return images
        .filter(isSafeNewImageData)
        .slice(0, IMAGE_LIMITS.maxCount);
    }
    if (isSafeImageData(legacyImage)) return [legacyImage];
    return [];
  }

  // 글에 저장된 사진 목록 — 새 형식(images_data 배열) 우선, 없으면 예전 image_data 1장.
  function getPostImages(post) {
    if (!post) return [];
    if (Array.isArray(post.images_data)) {
      const list = post.images_data
        .filter(function (v) { return isSafeImageData(v); })
        .slice(0, IMAGE_LIMITS.maxCount);
      if (list.length) return list;
    }
    if (isSafeImageData(post.image_data)) return [post.image_data];
    return [];
  }

  function imageSizeLabel(dataUrl) {
    const comma = dataUrl.indexOf(",");
    const b64 = comma >= 0 ? dataUrl.length - comma - 1 : dataUrl.length;
    const bytes = Math.floor(b64 * 3 / 4);
    return bytes >= 1024 ? Math.round(bytes / 1024) + "KB" : bytes + "B";
  }

  function loadImageFromFile(file) {
    return new Promise(function (resolve, reject) {
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = function () { URL.revokeObjectURL(url); resolve(img); };
      img.onerror = function () { URL.revokeObjectURL(url); reject(new Error("IMAGE_LOAD_FAILED")); };
      img.src = url;
    });
  }

  // 선택한 사진 1장을 <canvas>에서 최대 960px·JPEG 0.78 품질로 줄여
  // data URL 길이 450,000자(≈ 원본 JPEG 400KB 이하)로 맞춰요.
  async function compressImage(file) {
    const img = await loadImageFromFile(file);
    const srcW = img.naturalWidth || img.width;
    const srcH = img.naturalHeight || img.height;
    if (!srcW || !srcH) throw new Error("IMAGE_LOAD_FAILED");

    const fitScale = Math.min(1, IMAGE_LIMITS.maxSide / Math.max(srcW, srcH));
    let w = Math.max(1, Math.round(srcW * fitScale));
    let h = Math.max(1, Math.round(srcH * fitScale));

    const canvas = document.createElement("canvas");
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("IMAGE_PROCESS_FAILED");

    const qualities = [IMAGE_LIMITS.quality, 0.72, 0.66, 0.6, 0.54, 0.48, 0.42];
    for (let pass = 0; pass < 8; pass++) {
      canvas.width = w;
      canvas.height = h;
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, w, h);
      ctx.drawImage(img, 0, 0, w, h);
      for (let i = 0; i < qualities.length; i++) {
        const dataUrl = canvas.toDataURL("image/jpeg", qualities[i]);
        if (isSafeNewImageData(dataUrl)) return { dataUrl: dataUrl, width: w, height: h };
      }
      w = Math.max(1, Math.round(w * 0.85));
      h = Math.max(1, Math.round(h * 0.85));
    }
    throw new Error("IMAGE_TOO_BIG");
  }

  function renderImagePreview() {
    const count = state.images.length;
    const has = count > 0;
    els.imagePreview.hidden = !has;
    els.imagePreview.replaceChildren();
    if (has) {
      state.images.forEach(function (item, index) {
        const thumb = el("div", "image-thumb");
        thumb.setAttribute("role", "listitem");
        thumb.dataset.imageIndex = String(index);

        const img = document.createElement("img");
        img.className = "image-preview-img";
        img.alt = "첨부한 사진 " + (index + 1) + " 미리보기";
        img.src = item.dataUrl;
        img.title = (index + 1) + "번째 사진 · " + item.width + "×" + item.height +
          " · 약 " + imageSizeLabel(item.dataUrl);
        thumb.appendChild(img);

        const removeBtn = el("button", "image-thumb-remove", "×");
        removeBtn.type = "button";
        removeBtn.dataset.imageRemove = String(index);
        removeBtn.setAttribute("aria-label", (index + 1) + "번째 사진 빼기");
        removeBtn.title = "이 사진 빼기";
        removeBtn.addEventListener("click", function () { removeImageAt(index); });
        thumb.appendChild(removeBtn);

        els.imagePreview.appendChild(thumb);
      });
    }
    if (els.imageCount) {
      els.imageCount.textContent = count + "/" + IMAGE_LIMITS.maxCount + "장";
      els.imageCount.classList.toggle("is-full", count >= IMAGE_LIMITS.maxCount);
    }
    els.imagePickBtn.classList.toggle("has-image", has);
    els.imagePickBtn.classList.toggle("is-full", count >= IMAGE_LIMITS.maxCount);
    els.imagePickBtn.textContent = state.imageBusy
      ? "사진 준비 중…"
      : "📷 사진 올리기 (선택, 최대 4장)";
  }

  function removeImageAt(index) {
    if (index < 0 || index >= state.images.length) return;
    state.images.splice(index, 1);
    if (els.postImage) els.postImage.value = "";
    renderImagePreview();
  }

  function clearPostImage() {
    state.images = [];
    state.imageBusy = false;
    if (els.postImage) els.postImage.value = "";
    renderImagePreview();
  }

  async function handleImageChange() {
    const files = els.postImage.files ? Array.prototype.slice.call(els.postImage.files) : [];
    if (files.length === 0) return;
    if (state.imageBusy) {
      els.postImage.value = "";
      return;
    }

    const remaining = IMAGE_LIMITS.maxCount - state.images.length;
    if (remaining <= 0) {
      toast("사진은 한 글에 최대 4장까지 올릴 수 있어요");
      els.postImage.value = "";
      return;
    }

    let accepted = files;
    if (files.length > remaining) {
      accepted = files.slice(0, remaining);
      toast("사진은 한 글에 최대 4장까지 올릴 수 있어요");
    }
    // 같은 사진을 다시 고를 수 있도록 입력값을 비워 둬요.
    els.postImage.value = "";

    state.imageBusy = true;
    renderImagePreview();
    if (!els.postError.hidden) setPostError("");

    let failMessage = "";
    try {
      for (let i = 0; i < accepted.length; i++) {
        if (state.images.length >= IMAGE_LIMITS.maxCount) break;
        const file = accepted[i];
        if (!/^image\//i.test(file.type || "")) {
          failMessage = "사진 파일만 올릴 수 있어요";
          continue;
        }
        if (typeof file.size === "number" && file.size > IMAGE_LIMITS.maxSourceBytes) {
          failMessage = "사진이 너무 커요. 25MB 이하 사진을 골라 주세요";
          continue;
        }
        try {
          const result = await compressImage(file);
          if (state.images.length < IMAGE_LIMITS.maxCount) {
            state.images.push({
              dataUrl: result.dataUrl,
              width: result.width,
              height: result.height
            });
            renderImagePreview();
          }
        } catch (err) {
          console.warn("[오이반] 사진 준비 실패:", err);
          if (err && err.message === "IMAGE_TOO_BIG") {
            failMessage = "사진을 400KB 이하로 줄이지 못했어요. 다른 사진으로 다시 시도해 주세요";
          } else {
            failMessage = "사진을 불러오지 못했어요. 다른 사진으로 다시 시도해 주세요";
          }
        }
      }
    } finally {
      state.imageBusy = false;
      renderImagePreview();
      if (failMessage) toast(failMessage);
    }
  }

  /* ── 사진 크게 보기 (라이트박스 · 여러 장 좌우 넘기기) ── */
  const lightboxState = { images: [], index: 0, altBase: "" };

  function renderLightbox() {
    const total = lightboxState.images.length;
    if (total === 0) return;
    const index = Math.max(0, Math.min(total - 1, lightboxState.index));
    lightboxState.index = index;
    const dataUrl = lightboxState.images[index];
    els.lightboxImg.src = dataUrl;
    els.lightboxImg.alt = total > 1
      ? ((lightboxState.altBase || "사진") + " (" + (index + 1) + "/" + total + ")")
      : (lightboxState.altBase || "사진 크게 보기");
    const multi = total > 1;
    els.lightboxPrev.hidden = !multi;
    els.lightboxNext.hidden = !multi;
    els.lightboxCounter.hidden = !multi;
    els.lightboxCounter.textContent = multi ? ((index + 1) + " / " + total) : "";
    els.lightbox.classList.toggle("is-multi", multi);
  }

  function openLightbox(images, startIndex, altBase) {
    const list = (Array.isArray(images) ? images : [images]).filter(function (v) {
      return isSafeImageData(v);
    }).slice(0, IMAGE_LIMITS.maxCount);
    if (list.length === 0) return;
    lightboxState.images = list;
    lightboxState.index = Math.max(0, Math.min(list.length - 1, Number(startIndex) || 0));
    lightboxState.altBase = altBase || "사진 크게 보기";
    renderLightbox();
    if (typeof els.lightbox.showModal === "function") {
      if (!els.lightbox.open) els.lightbox.showModal();
    } else {
      toast("이 브라우저에서는 사진 크게 보기를 지원하지 않아요");
    }
  }

  function stepLightbox(delta) {
    const total = lightboxState.images.length;
    if (total <= 1) return;
    lightboxState.index = (lightboxState.index + delta + total) % total;
    renderLightbox();
  }

  function closeLightbox() {
    if (els.lightbox && els.lightbox.open) els.lightbox.close();
  }

  async function handlePostSubmit(event) {
    event.preventDefault();
    if (state.actionBusy) return;

    const isTeacherPost = state.isTeacher;
    const author = isTeacherPost ? CFG.TEACHER_NAME : els.postAuthor.value.trim();
    const stage = normalizeStage(els.postStage.value, new Date().toISOString());
    const tag = els.postTag.value || TAGS[0];
    const content = els.postContent.value.replace(/\r\n/g, "\n").trim();

    if (!isTeacherPost && author.length === 0) {
      setPostError("이름을 적어 주세요.");
      els.postAuthor.focus();
      return;
    }
    if (!isTeacherPost && author.length > LIMITS.author) {
      setPostError("이름은 " + LIMITS.author + "자까지 쓸 수 있어요.");
      els.postAuthor.focus();
      return;
    }
    if (content.length === 0) {
      setPostError("하고 싶은 말을 한 줄 이상 적어 주세요.");
      els.postContent.focus();
      return;
    }
    if (content.length > LIMITS.content) {
      setPostError("글은 " + LIMITS.content + "자까지 쓸 수 있어요.");
      els.postContent.focus();
      return;
    }

    if (state.imageBusy) {
      setPostError("사진을 준비하는 중이에요. 잠시만 기다렸다가 다시 눌러 주세요.");
      return;
    }
    if (isTeacherPost && MODE === "online" && !state.teacherCode) {
      setTeacherMode(false);
      setPostError("선생님 인증이 풀렸어요. 다시 로그인해 주세요.");
      return;
    }

    const imagesData = state.images
      .map(function (item) { return item.dataUrl; })
      .filter(isSafeNewImageData)
      .slice(0, IMAGE_LIMITS.maxCount);

    setPostError("");
    state.actionBusy = true;
    els.postSubmit.disabled = true;
    els.postSubmit.textContent = "올리는 중…";

    try {
      const created = await api.createPost({
        author: author,
        stage: stage,
        tag: tag,
        content: content,
        images_data: imagesData,
        is_teacher: isTeacherPost
      });

      if (!isTeacherPost) saveStudentName(author);

      els.postContent.value = "";
      updatePostCounter();
      clearPostImage();

      // 새 글이 보이도록 필터를 풀어요.
      state.activeTag = ALL_TAG;
      state.activeStage = ALL_STAGE;
      state.query = "";
      els.searchInput.value = "";
      syncFilterChips();
      syncStageTabs();
      if (created && created.id) state.highlightPostId = created.id;

      toast(isTeacherPost ? "선생님의 안부가 올라갔어요 🌱" : "안부를 남겼어요. 고마워요! 🌱");
      try {
        await loadData({ silent: true, force: true });
      } catch (loadErr) {
        console.warn(loadErr);
      }
    } catch (err) {
      console.warn("[오이반] 글 올리기 실패:", err);
      if (err && err.code === "INVALID_ROOM_CODE") {
        lockApp();
        showGateError("입장 비밀번호가 바뀌어 다시 입력이 필요해요.");
      } else if (err && err.code === "INVALID_TEACHER_CODE") {
        setTeacherMode(false);
        setPostError("선생님 인증이 풀렸어요. 다시 로그인해 주세요.");
      } else if (err && err.code === "STORAGE_FULL") {
        setPostError("이 기기의 저장 공간이 부족해 저장하지 못했어요. 사진 없는 글이나 더 작은 사진으로 다시 시도해 주세요.");
      } else if (err && err.code === "INVALID_IMAGE") {
        setPostError("사진 형식이 올바르지 않아요. 다른 사진으로 다시 시도해 주세요.");
      } else {
        setPostError("글을 올리지 못했어요. 잠시 후 다시 시도해 주세요.");
      }
    } finally {
      state.actionBusy = false;
      els.postSubmit.disabled = false;
      els.postSubmit.textContent = "안부 남기기";
    }
  }

  /* ──────────────────────────────────────────────────────────
     14. 댓글 · 공감 · 삭제
     ────────────────────────────────────────────────────────── */
  async function handleCommentSubmit(event, postId, inputEl, submitBtn) {
    event.preventDefault();
    if (state.actionBusy) return;

    const content = inputEl.value.replace(/\r\n/g, "\n").trim();
    const isTeacherComment = state.isTeacher;
    const author = isTeacherComment ? CFG.TEACHER_NAME : String(state.nameDraft || "").trim();

    if (!isTeacherComment && author.length === 0) {
      toast("댓글에 이름을 먼저 적어 주세요");
      const form = inputEl.closest("form");
      const nameInput = form ? form.querySelector(".comment-name") : null;
      if (nameInput) nameInput.focus();
      return;
    }
    if (content.length === 0) {
      toast("댓글 내용을 한 줄 적어 주세요");
      inputEl.focus();
      return;
    }
    if (content.length > LIMITS.comment) {
      toast("댓글은 " + LIMITS.comment + "자까지 쓸 수 있어요");
      return;
    }
    if (isTeacherComment && MODE === "online" && !state.teacherCode) {
      setTeacherMode(false);
      toast("선생님 인증이 풀렸어요. 다시 로그인해 주세요");
      return;
    }

    state.actionBusy = true;
    if (submitBtn) submitBtn.disabled = true;

    try {
      await api.addComment({
        post_id: postId,
        author: author,
        content: content,
        is_teacher: isTeacherComment
      });
      if (!isTeacherComment) saveStudentName(author);
      state.drafts.delete(postId);
      toast(isTeacherComment ? "답글을 남겼어요 🌱" : "댓글을 남겼어요 🌱");
      try {
        await loadData({ silent: true, force: true });
      } catch (loadErr) {
        console.warn(loadErr);
      }
    } catch (err) {
      console.warn("[오이반] 댓글 올리기 실패:", err);
      if (submitBtn) submitBtn.disabled = false;
      if (err && err.code === "INVALID_ROOM_CODE") {
        lockApp();
        showGateError("입장 비밀번호가 바뀌어 다시 입력이 필요해요.");
      } else if (err && err.code === "INVALID_TEACHER_CODE") {
        setTeacherMode(false);
        toast("선생님 인증이 풀렸어요. 다시 로그인해 주세요");
      } else {
        toast("댓글을 올리지 못했어요. 잠시 후 다시 시도해 주세요.");
      }
    } finally {
      state.actionBusy = false;
    }
  }

  async function toggleLike(postId) {
    if (state.likedBusy.has(postId)) return;
    const post = state.posts.find(function (p) { return p.id === postId; });
    if (!post) return;

    state.likedBusy.add(postId);

    const wasLiked = isLiked(postId);
    const previousHearts = Number(post.hearts) || 0;
    const delta = wasLiked ? -1 : 1;
    const nextHearts = Math.max(0, previousHearts + delta);

    // 화면에는 바로 반영하고, 저장에 실패하면 되돌려요.
    post.hearts = nextHearts;
    setLiked(postId, !wasLiked);
    renderFeed();

    try {
      const saved = await api.toggleHeart(postId, delta);
      if (typeof saved === "number" && isFinite(saved)) post.hearts = saved;
      state.dataSig = "";
      renderFeed();
    } catch (err) {
      console.warn("[오이반] 공감 저장 실패:", err);
      post.hearts = previousHearts;
      setLiked(postId, wasLiked);
      if (err && err.code === "INVALID_ROOM_CODE") {
        lockApp();
        showGateError("입장 비밀번호가 바뀌어 다시 입력이 필요해요.");
      } else {
        toast("공감을 저장하지 못했어요. 잠시 후 다시 시도해 주세요.");
      }
      if (state.entered) renderFeed();
    } finally {
      state.likedBusy.delete(postId);
    }
  }

  async function deletePostFlow(postId) {
    const post = state.posts.find(function (p) { return p.id === postId; });
    const ok = await confirmDialog({
      title: "글을 삭제할까요?",
      message: (post && post.author ? post.author + " 님이 남긴 글" : "이 글") + "과 달린 댓글이 함께 사라져요. 되돌릴 수 없어요.",
      okLabel: "삭제하기"
    });
    if (!ok) return;

    try {
      await api.deletePost(postId);
      state.posts = state.posts.filter(function (p) { return p.id !== postId; });
      state.comments = state.comments.filter(function (c) { return c.post_id !== postId; });
      state.drafts.delete(postId);
      setLiked(postId, false);
      state.dataSig = "";
      renderFeed();
      toast("글을 삭제했어요");
      try {
        await loadData({ silent: true, force: true });
      } catch (loadErr) {
        console.warn(loadErr);
      }
    } catch (err) {
      console.warn("[오이반] 글 삭제 실패:", err);
      if (err && err.code === "INVALID_ROOM_CODE") {
        lockApp();
        showGateError("입장 비밀번호가 바뀌어 다시 입력이 필요해요.");
      } else if (err && err.code === "INVALID_TEACHER_CODE") {
        setTeacherMode(false);
        toast("선생님 인증이 풀렸어요. 다시 로그인해 주세요");
      } else {
        toast("삭제하지 못했어요. 잠시 후 다시 시도해 주세요.");
      }
    }
  }

  async function deleteCommentFlow(commentId) {
    const ok = await confirmDialog({
      title: "댓글을 삭제할까요?",
      message: "삭제한 댓글은 되돌릴 수 없어요.",
      okLabel: "삭제하기"
    });
    if (!ok) return;

    try {
      await api.deleteComment(commentId);
      state.comments = state.comments.filter(function (c) { return c.id !== commentId; });
      state.dataSig = "";
      renderFeed();
      toast("댓글을 삭제했어요");
      try {
        await loadData({ silent: true, force: true });
      } catch (loadErr) {
        console.warn(loadErr);
      }
    } catch (err) {
      console.warn("[오이반] 댓글 삭제 실패:", err);
      if (err && err.code === "INVALID_ROOM_CODE") {
        lockApp();
        showGateError("입장 비밀번호가 바뀌어 다시 입력이 필요해요.");
      } else if (err && err.code === "INVALID_TEACHER_CODE") {
        setTeacherMode(false);
        toast("선생님 인증이 풀렸어요. 다시 로그인해 주세요");
      } else {
        toast("삭제하지 못했어요. 잠시 후 다시 시도해 주세요.");
      }
    }
  }

  /* ──────────────────────────────────────────────────────────
     15. 이벤트 연결
     ────────────────────────────────────────────────────────── */
  function bindEvents() {
    // 입장 게이트
    els.gateForm.addEventListener("submit", handleGateSubmit);
    els.gatePassword.addEventListener("input", function () {
      if (!els.gateError.hidden) els.gateError.hidden = true;
    });

    // 상단 바
    els.lockBtn.addEventListener("click", lockApp);
    els.teacherBtn.addEventListener("click", openTeacherDialog);
    els.teacherOffBtn.addEventListener("click", function () {
      setTeacherMode(false);
      toast("선생님 모드가 꺼졌어요");
    });

    // 글쓰기
    els.postForm.addEventListener("submit", handlePostSubmit);
    els.postContent.addEventListener("input", function () {
      updatePostCounter();
      if (!els.postError.hidden) setPostError("");
    });
    els.postAuthor.addEventListener("input", function () {
      state.nameDraft = els.postAuthor.value;
      if (!els.postError.hidden) setPostError("");
    });

    // 사진 첨부 (여러 장 선택·이어서 추가, 최대 4장)
    els.postImage.addEventListener("change", handleImageChange);

    // 사진 크게 보기(라이트박스): 닫기 · 좌우 넘기기 · 키보드 화살표
    els.lightboxClose.addEventListener("click", closeLightbox);
    els.lightboxPrev.addEventListener("click", function () { stepLightbox(-1); });
    els.lightboxNext.addEventListener("click", function () { stepLightbox(1); });
    [els.lightbox, els.lightboxInner].forEach(function (node) {
      if (!node) return;
      node.addEventListener("click", function (event) {
        if (event.target === node) closeLightbox();
      });
    });
    document.addEventListener("keydown", function (event) {
      if (!els.lightbox || !els.lightbox.open) return;
      if (event.key === "ArrowLeft") {
        if (lightboxState.images.length > 1) { event.preventDefault(); stepLightbox(-1); }
      } else if (event.key === "ArrowRight") {
        if (lightboxState.images.length > 1) { event.preventDefault(); stepLightbox(1); }
      }
    });
    els.lightbox.addEventListener("close", function () {
      els.lightboxImg.removeAttribute("src");
      lightboxState.images = [];
      lightboxState.index = 0;
      els.lightboxPrev.hidden = true;
      els.lightboxNext.hidden = true;
      els.lightboxCounter.hidden = true;
      els.lightboxCounter.textContent = "";
      els.lightbox.classList.remove("is-multi");
    });

    // 검색
    let searchTimer = null;
    els.searchInput.addEventListener("input", function () {
      window.clearTimeout(searchTimer);
      searchTimer = window.setTimeout(function () {
        state.query = els.searchInput.value.trim();
        renderFeed();
      }, 120);
    });

    // 빈 목록 버튼
    els.emptyAction.addEventListener("click", function () {
      const filtered = isFiltered();
      if (filtered) {
        resetFilters();
        window.scrollTo({ top: 0, behavior: "smooth" });
      } else {
        if (els.composer && els.composer.scrollIntoView) {
          els.composer.scrollIntoView({ behavior: "smooth", block: "center" });
        }
        if (state.isTeacher || els.postAuthor.value.trim()) {
          els.postContent.focus();
        } else {
          els.postAuthor.focus();
        }
      }
    });

    // 댓글 입력 중 자동 새로고침이 미뤄졌다면, 입력칸에서 손을 뗄 때 다시 그려요.
    els.feed.addEventListener("focusout", function () {
      window.setTimeout(function () {
        if (!state.pendingRender) return;
        const active = document.activeElement;
        const typingInFeed = active && els.feed.contains(active) &&
          (active.tagName === "INPUT" || active.tagName === "TEXTAREA");
        if (!typingInFeed) {
          state.pendingRender = false;
          renderFeed();
        }
      }, 0);
    });

    // 선생님 다이얼로그
    els.teacherForm.addEventListener("submit", handleTeacherSubmit);
    els.teacherLogoutBtn.addEventListener("click", handleTeacherLogout);
    els.teacherPassword.addEventListener("input", function () {
      if (!els.teacherError.hidden) els.teacherError.hidden = true;
    });

    // 다이얼로그 공통: 닫기 버튼, 바깥(배경) 클릭으로 닫기
    Array.prototype.forEach.call(document.querySelectorAll("[data-close-dialog]"), function (btn) {
      btn.addEventListener("click", function () {
        const dlg = btn.closest("dialog");
        closeDialog(dlg);
      });
    });
    [els.teacherDialog, els.confirmDialog].forEach(function (dlg) {
      dlg.addEventListener("click", function (event) {
        if (event.target === dlg) dlg.close();
      });
    });
  }

  /* ──────────────────────────────────────────────────────────
     16. 시작
     ────────────────────────────────────────────────────────── */
  async function init() {
    applyConfig();
    buildStageSelect();
    buildTagSelect();
    buildFilters();
    updatePostCounter();
    renderImagePreview();
    updateModeNote();
    bindEvents();

    if (MODE === "online") {
      // 기기에 임시로 기억해 둔 입장 번호를 서버에 다시 확인한 뒤에만 들어가요.
      const savedCode = storage.get(K.roomCode, "");
      if (typeof savedCode === "string" && savedCode.length > 0) {
        try {
          const ok = await api.verifyRoom(savedCode);
          if (ok) {
            state.roomCode = savedCode;
            enterApp();
            return;
          }
          storage.remove(K.roomCode);
        } catch (err) {
          // 연결이 안 될 때는 저장해 둔 번호를 지우지 않아요.
          console.warn("[오이반] 저장된 입장 번호 확인 실패:", err);
        }
      }
      showGate();
    } else {
      const saved = storage.get(K.entered, null);
      if (saved && saved === LOCAL_ENTERED_MARK) enterApp();
      else showGate();
    }
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
