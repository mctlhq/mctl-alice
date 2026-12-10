// Shared by mctl-alice web pages. Theme handling, i18n, and MCP URL utilities.
(function () {
  var root = document.documentElement;

  // ── Theme toggle ─────────────────────────────────────────────────────────
  var storedTheme = null;
  try { storedTheme = localStorage.getItem("alice-theme"); } catch (e) {}
  if (storedTheme === "light" || storedTheme === "dark") root.setAttribute("data-theme", storedTheme);

  var themeToggle = document.getElementById("theme-toggle");
  if (themeToggle) {
    themeToggle.hidden = false;
    themeToggle.addEventListener("click", function () {
      var current = root.getAttribute("data-theme");
      if (!current) {
        current = window.matchMedia("(prefers-color-scheme: light)").matches ? "light" : "dark";
      }
      var next = current === "dark" ? "light" : "dark";
      root.setAttribute("data-theme", next);
      try { localStorage.setItem("alice-theme", next); } catch (e) {}
    });
  }

  // ── Mobile navigation drawer ─────────────────────────────────────────────
  // site.css owns the look (data-nav-open on the header opens the drawer, up to
  // 980px); the behaviour is here: toggle, Escape, click outside, resize past
  // the breakpoint, and focus back to the burger.
  var navHeader = document.querySelector(".mctl-site-header");
  var navBurger = document.getElementById("nav-burger");
  var navList = document.getElementById("site-nav");
  if (navHeader && navBurger && navList) {
    var closeNav = function (returnFocus) {
      if (!navHeader.hasAttribute("data-nav-open")) return;
      navHeader.removeAttribute("data-nav-open");
      navBurger.setAttribute("aria-expanded", "false");
      if (returnFocus) navBurger.focus();
    };
    navBurger.addEventListener("click", function () {
      var open = navHeader.hasAttribute("data-nav-open");
      if (open) {
        closeNav(false);
      } else {
        navHeader.setAttribute("data-nav-open", "");
        navBurger.setAttribute("aria-expanded", "true");
      }
    });
    document.addEventListener("keydown", function (event) {
      if (event.key === "Escape") closeNav(true);
    });
    document.addEventListener("pointerdown", function (event) {
      if (!navHeader.hasAttribute("data-nav-open")) return;
      if (navList.contains(event.target) || navBurger.contains(event.target)) return;
      closeNav(false);
    });
    navList.addEventListener("click", function (event) {
      if (event.target.closest && event.target.closest("a")) closeNav(false);
    });
    if (window.matchMedia) {
      var wideQuery = window.matchMedia("(min-width: 981px)");
      var onWide = function (event) {
        if (event.matches) closeNav(false);
      };
      // Safari before 14 only has the deprecated addListener.
      if (wideQuery.addEventListener) wideQuery.addEventListener("change", onWide);
      else if (wideQuery.addListener) wideQuery.addListener(onWide);
    }
  }

  // ── Dynamic MCP endpoint URL based on current host ──────────────────────
  var origin = window.location.origin;
  var mcpUrl = origin + "/mcp";
  var sseUrl = origin + "/sse";

  function updateUrls() {
    var targetMcp = document.getElementById("mcp-url");
    if (targetMcp) targetMcp.textContent = mcpUrl;

    Array.prototype.forEach.call(document.querySelectorAll(".mcp-url-slot"), function (slot) {
      slot.textContent = mcpUrl;
    });

    Array.prototype.forEach.call(document.querySelectorAll(".sse-url-slot"), function (slot) {
      slot.textContent = sseUrl;
    });
  }
  updateUrls();

  // ── Copy URL button ─────────────────────────────────────────────────────
  var copy = document.getElementById("copy-url");
  var copyTimer = null;
  if (copy && navigator.clipboard) {
    copy.addEventListener("click", function () {
      navigator.clipboard.writeText(mcpUrl).then(function () {
        if (copyTimer) clearTimeout(copyTimer);
        copy.textContent = copy.dataset.done || "Скопировано!";
        copyTimer = setTimeout(function () {
          copy.textContent = copy.dataset.idle || "Скопировать MCP URL";
          copyTimer = null;
        }, 1600);
      });
    });
  } else if (copy) {
    copy.hidden = true;
  }

  // ── Multi-language (i18n) ────────────────────────────────────────────────
  var translations = {
    ru: {
      meta_title: "Алиса MCP — Управление Яндекс Станцией и умным домом | mctl-alice",
      meta_desc: "Готовый MCP-сервер для колонок Яндекс Станция с Алисой. Голосовые команды текстом, музыка, сценарии умного дома, громкость и TTS через Claude и Cursor.",
      nav_login: "Вход (OAuth)",
      nav_cookie: "Quasar Cookie",
      nav_github: "GitHub",
      hero_eyebrow: "Model Context Protocol",
      hero_title: "Голосовое управление Яндекс Станцией<br>и умным домом для AI-ассистентов",
      hero_lead: "mctl-alice соединяет ваших AI-ассистентов (Claude, ChatGPT и другие MCP-клиенты) с умными колонками Яндекс Станция и устройствами умного дома. Произносите произвольные фразы (TTS), симулируйте голосовые команды текстом, управляйте громкостью, музыкой и сценариями.",
      meta_og_image_alt: "mctl-alice: AI-ассистенты для колонок Алиса и Умного дома Яндекса",
      jsonld_description: "Алиса MCP: Model Context Protocol сервер для колонок Яндекс Станция и умного дома",
      hero_copy_idle: "Скопировать MCP URL",
      hero_copy_done: "Скопировано!",
      hero_login_btn: "Войти через Яндекс",
      stats_calls: "Вызовов инструментов",
      stats_accounts: "Подключили ассистента",
      stats_by: "Кто подключил",
      stats_other: "Другие",
      stats_active: "Активны за 30 дней",
      stats_online: "Сессий онлайн сейчас",
      features_title: "Возможности",
      features_subtitle: "Все ключевые сценарии взаимодействия с голосовым помощником Алиса в виде стандартных инструментов MCP.",
      card_cmd_title: "Симуляция голосовых команд",
      card_cmd_desc: "Выполнение любых команд текстом ровно так, как если бы вы произнесли их вслух в микрофон колонки: «Включи джаз», «Какая погода завтра», «Выключи свет везде».",
      card_tts_title: "Произвольная речь (TTS)",
      card_tts_desc: "Озвучивание любого произвольного текста через выбранную колонку. Идеально для голосовых уведомлений, напоминаний, утренних сводок и ответов ассистента.",
      card_vol_title: "Управление громкостью",
      card_vol_desc: "Точная регулировка громкости от 1 до 10 для конкретной колонки, комнаты или устройства по умолчанию.",
      card_media_title: "Управление медиа-плеером",
      card_media_desc: "Пауза, возобновление проигрывания, остановка трека, переключение на следующий или предыдущий трек в Яндекс Музыке.",
      card_discovery_title: "Обнаружение умного дома",
      card_discovery_desc: "Автоматическое получение списка всех колонок, комнат, групп и умных устройств пользователя с информацией об их возможностях.",
      card_scenarios_title: "Сценарии автоматизации",
      card_scenarios_desc: "Мгновенный триггер настроенных сценариев умного дома Яндекса по их названию или идентификатору («Доброе утро», «Ушел из дома», «Кино»).",
      tools_title: "Инструменты MCP",
      tools_subtitle: "Набор инструментов, регистрируемых сервером mctl-alice. AI-ассистент вызывает их автоматически в диалоге.",
      th_tool: "Инструмент",
      th_desc: "Назначение",
      th_params: "Параметры",
      th_action: "Действие",
      badge_read: "чтение",
      badge_control: "управление",
      badge_scenario: "сценарий",
      desc_devices: "Список всех колонок, комнат и умных устройств.",
      desc_cmd: "Выполнение голосовой команды текстом (прямая симуляция речи).",
      desc_say: "Синтез произвольной речи через колонку (TTS-сообщения).",
      desc_vol: "Установка громкости от 1 до 10.",
      desc_media: "Управление плеером: play, pause, stop, next, prev.",
      desc_scenario: "Запуск сценария умного дома по названию или ID.",
      prompts_title: "Примеры запросов к ассистенту",
      prompts_subtitle: "После подключения просто общайтесь с вашим AI-ассистентом на естественном языке.",
      prompt_1: "<strong>«Какие колонки Алиса у меня есть и в каких комнатах?»</strong> — ассистент вызывает <code>alice_list_devices</code> и показывает список с именами и расположением.",
      prompt_2: "<strong>«Включи джаз на колонке в гостиной»</strong> — ассистент симулирует голосовую команду для станции в гостиной через <code>alice_send_command</code>.",
      prompt_3: "<strong>«Сделай громкость 4 на кухне»</strong> — <code>alice_set_volume</code> меняет громкость целевого устройства.",
      prompt_4: "<strong>«Скажи через колонку в детской, что пора обедать»</strong> — <code>alice_say_phrase</code> синтезирует речь через нужную станцию.",
      prompt_5: "<strong>«Поставь музыку на паузу»</strong> — <code>alice_media_control</code> приостанавливает текущее воспроизведение.",
      prompt_6: "<strong>«Запусти сценарий Спокойной ночи»</strong> — <code>alice_trigger_scenario</code> активирует вечернюю автоматизацию.",
      ecosystem_title: "Больше возможностей с MCTL",
      ecosystem_subtitle: "Подключите другие инструменты к AI-ассистенту или разверните свои сервисы.",
      ecosystem_telegram_title: "Telegram для AI-ассистентов",
      ecosystem_telegram_desc: "Подключите Telegram к Claude и ChatGPT через MCP, чтобы работать с чатами и сообщениями.",
      ecosystem_platform_title: "Платформа MCTL для разработчиков",
      ecosystem_platform_desc: "Развёртывайте свои сервисы в Kubernetes с GitOps, секретами Vault и MCP-инструментами.",
      ecosystem_docs_title: "Документация платформы MCTL",
      ecosystem_docs_desc: "Изучите настройку платформы, развёртывание сервисов и интеграции MCP.",
      setup_title: "Как подключить",
      setup_subtitle: "Три простых шага для подключения к вашим любимым AI-клиентам.",
      setup_step1_title: "Шаг 1. Добавьте коннектор в вашего AI-ассистента:",
      setup_step1_endpoint_label: "Используйте публичный эндпоинт:",
      setup_step1_claude: "• <strong>Claude.ai</strong>: перейдите в <em>Customize → Connectors → “+” → Add custom connector</em>, вставьте URL <code class=\"mcp-url-slot\">" + mcpUrl + "</code> (или SSE: <code class=\"sse-url-slot\">" + sseUrl + "</code>) и нажмите <em>Add</em>.",
      setup_step1_chatgpt: "• <strong>ChatGPT</strong>: откройте <em>Plugins</em> (chatgpt.com/plugins), нажмите <em>«+»</em> и выберите добавление custom MCP-сервера, укажите URL <code class=\"mcp-url-slot\">" + mcpUrl + "</code>. Сервер поддерживает RFC 8414 &amp; OAuth 2.1 — ChatGPT автоматически проведет вас через авторизацию в Яндексе.",
      setup_step2_title: "Шаг 2. Авторизуйтесь в Яндексе (OAuth):",
      setup_step2_desc: "При подключении через ChatGPT или Claude.ai окно авторизации Яндекса откроется автоматически. Вы также можете выполнить вход заранее на странице <a href=\"/auth/login\">/auth/login</a>. Это свяжет ваш токен управления умным домом с сессией MCP.",
      setup_step3_title: "Шаг 3 (Опционально). Настройте Quasar Cookie для динамического TTS:",
      setup_step3_desc: "Официальный API Умного дома Яндекса управляет устройствами и запускает сценарии. Для синтеза речи (TTS) и произвольных текстовых команд подключите неофициальный Quasar API на странице <a href=\"/auth/cookie\">/auth/cookie</a>: он использует вашу веб-сессию Яндекса.",
      faq_title: "Частые вопросы",
      faq_q1: "Безопасно ли подключать умный дом через mctl-alice?",
      faq_a1: "Вход идёт через OAuth 2.1 с PKCE. Токены Яндекса хранятся зашифрованными (AES-256-GCM), а токены ИИ-клиентов — только в виде хешей. Устройствами умного дома сервис управляет через официальный API Умного дома Яндекса. Синтез речи и текстовые команды на колонках работают через Quasar — неофициальный API веб-интерфейса Яндекса. Он подключается только по вашему желанию и может перестать работать без предупреждения.",
      faq_q2: "Какие модели колонок Яндекс Станция поддерживаются?",
      faq_a2: "Поддерживаются все актуальные модели: Яндекс Станция Макс, Станция Миди, Станция 2, Станция Лайт, Станция Мини, Станция Дуо Макс, а также сторонние устройства с поддержкой голосового помощника Алиса.",
      faq_q3: "В чем разница между IoT API и Quasar API?",
      faq_a3: "API Умного дома Яндекса — официальный и документированный: он показывает устройства, их состояние и сценарии и управляет ими. Quasar — неофициальный внутренний API, которым пользуется веб-интерфейс Яндекса. Для него нужна ваша веб-сессия Яндекса, и через него работают синтез речи (TTS) и текстовые команды. Яндекс не поддерживает Quasar для сторонних сервисов, а сессия даёт доступ шире, чем OAuth, поэтому подключайте его только если вам нужны эти функции.",
      faq_q4: "Можно ли управлять устройствами умного дома других брендов?",
      faq_a4: "Да! Любое устройство (лампочки, розетки, реле, роботы-пылесосы, кондиционеры), привязанное к вашему умному дому в приложении «Дом с Алисой», доступно для симуляции команд и запуска через сценарии.",
      faq_q5: "Как подключить Алису к ChatGPT?",
      faq_a5: "В ChatGPT откройте пользовательские подключения (Plugins / Custom MCP) и укажите адрес сервера: <code>https://alice.mctl.ai/mcp</code>. Авторизуйтесь через Яндекс ID и подтвердите доступ к устройствам. После этого ChatGPT сможет отвечать на вопросы о состоянии умного дома и управлять им. Пошаговые действия описаны в <a href=\"/setup\">инструкции по подключению</a>.",
      faq_q6: "Как подключить Яндекс Станцию к ChatGPT и воспроизводить речь?",
      faq_a6: "Для управления колонками и синтеза речи подключите режим Quasar в <a href=\"/account\">личном кабинете</a>. Это позволит ChatGPT передавать фразы для озвучивания на колонку через инструмент <code>alice_say_phrase</code> (TTS) или запускать команды через <code>alice_send_command</code>.",
      footer_part: "mctl-alice — часть платформы <a href=\"https://mctl.ai\" target=\"_blank\" rel=\"noopener\">mctl</a>. Независимый проект, не связан с ООО «Яндекс» и не одобрен им; «Яндекс», «Алиса» и «Яндекс Станция» — товарные знаки их владельцев.",
      nav_home: "Главная",
      cookie_page_title: "mctl-alice — Настройка Quasar Cookie",
      cookie_title: "mctl-alice — Настройка Quasar (Динамический голос и команды)",
      cookie_lead: "Официальный API Умного дома Яндекса не умеет произносить произвольный текст (TTS) и выполнять текстовые команды на колонках Алиса без заранее созданных сценариев.<br>Quasar — неофициальный API веб-интерфейса Яндекса. Он подключается через вашу веб-сессию Яндекса и открывает синтез речи и произвольные команды на всех ваших колонках. Сессия даёт доступ шире, чем OAuth, и Яндекс может изменить этот API без предупреждения.",
      cookie_instructions_title: "Инструкция по настройке:",
      cookie_step1: "Откройте <a href=\"https://yandex.ru/iot\" target=\"_blank\" rel=\"noopener\">yandex.ru/iot</a> или <a href=\"https://yandex.ru\" target=\"_blank\" rel=\"noopener\">yandex.ru</a> в браузере под вашим аккаунтом Яндекса.",
      cookie_step2: "Откройте консоль разработчика DevTools (нажмите <code>F12</code> или <code>Cmd + Option + I</code> на Mac).",
      cookie_step3: "Перейдите на вкладку <strong>Application</strong> (или <strong>Storage</strong>) → <strong>Cookies</strong> → <code>https://yandex.ru</code>.",
      cookie_step4: "Найдите строку с куки <code>Session_id</code> и скопируйте её значение (или скопируйте всю строку заголовка Cookie).",
      cookie_step5: "Вставьте в поле ввода ниже и нажмите <strong>Сохранить и проверить</strong>.",
      cookie_label: "Значение Cookie (Session_id):",
      cookie_placeholder: "Session_id=3:17... или значение Session_id",
      cookie_btn_save: "Сохранить и проверить",
      cookie_btn_home: "Вернуться на главную",
      cookie_qr_title: "Быстрая настройка через QR-код (Рекомендуется)",
      cookie_qr_desc: "Отсканируйте QR-код камерой телефона или приложением Яндекс. Сессия будет настроена автоматически без ручного поиска кук.",
      cookie_qr_waiting: "Ожидание сканирования QR-кода...",
      cookie_qr_mobile_btn: "Открыть в приложении Яндекс",
      cookie_qr_refresh: "Обновить QR-код",
      cookie_qr_success: "Авторизация успешна! Quasar Cookie настроены автоматически.",
      cookie_qr_expired: "Срок действия QR-кода истёк. Нажмите «Обновить QR-код».",
      cookie_qr_start: "Показать QR-код для входа",
      cookie_qr_scope_title: "Вход по QR даёт больше прав, чем вход через OAuth",
      cookie_qr_scope_desc: "OAuth даёт сервису доступ только к API умного дома. При входе по QR сервис получает cookie веб-сессии вашего аккаунта Яндекса (Session_id) и использует её для неофициального Quasar API: синтез речи и команды на колонках. Cookie хранится зашифрованной, пока вы не отключите Quasar или не удалите аккаунт.",
      cookie_manual_toggle: "Или настроить вручную через DevTools...",
      callback_success_page_title: "mctl-alice — Авторизация успешна",
      callback_success_title: "mctl-alice — Успешный вход",
      callback_success_msg: "Аккаунт Яндекса подключён: mctl-alice получил доступ к вашему Умному дому. Вернитесь в AI-ассистента и попросите, например, показать список устройств.",
      callback_speakers_found: "Найденные колонки:",
      callback_no_speakers: "Колонки не найдены в умном доме, но токен успешно получен и сохранен.",
      callback_btn_home: "На главную",
      callback_btn_cookie: "Настроить Quasar Cookie",
      callback_btn_retry: "Попробовать снова",
      callback_error_page_title: "mctl-alice — Ошибка авторизации",
      callback_error_title: "mctl-alice — Ошибка авторизации",
      callback_status_obtaining: "Получение токена...",
      callback_status_connecting: "Токен получен. Подключение к колонкам...",
      callback_status_connected: "Успешно! Умный дом подключен к mctl-alice.",
      callback_status_token_missing: "Токен не обнаружен в URL перенаправления.",
      oauth_consent_title: "Авторизация приложения",
      oauth_consent_lead: "Приложение запрашивает доступ к вашему серверу Alice MCP",
      oauth_app_name: "Приложение:",
      oauth_redirect_uri: "Redirect URI:",
      oauth_scopes_title: "Запрашиваемые права доступа:",
      oauth_scope_view: "Просмотр списка комнат, устройств, датчиков и их состояния",
      oauth_scope_control: "Управление устройствами: включение и выключение, свет, громкость, медиа, запуск сценариев",
      oauth_scope_quasar: "Колонки: произнести фразу или выполнить голосовую команду (нужна подключённая cookie Quasar)",
      oauth_account_label: "Аккаунт Яндекса (умный дом, к которому выдаётся доступ):",
      oauth_account_switch: "Не тот аккаунт? Выйдите в <a href=\"/account\" target=\"_blank\" rel=\"noopener\">личном кабинете</a> и начните подключение в ИИ-клиенте заново.",
      oauth_whole_home: "Доступ выдаётся ко всему дому: ко всем устройствам, комнатам, сценариям и колонкам этого аккаунта Яндекса, включая добавленные позже. Выбрать отдельные устройства нельзя.",
      oauth_retention_title: "Что сохраняется",
      oauth_retention_tokens: "Приложение получит токен MCP на 30 дней; мы храним только его SHA-256 хеш.",
      oauth_retention_yandex: "Ваши токены Яндекса (и cookie Quasar, если вы её подключили) хранятся зашифрованными AES-256-GCM, пока вы не удалите аккаунт.",
      oauth_retention_revoke: "Отозвать доступ приложения или удалить аккаунт можно в любой момент в личном кабинете; резервные копии хранятся около 14 дней.",
      oauth_btn_approve: "Разрешить доступ",
      oauth_btn_deny: "Отклонить",
      oauth_continue_title: "Возврат в приложение",
      oauth_continue_lead: "Сейчас вы вернётесь в приложение. Если этого не произошло, нажмите кнопку.",
      oauth_continue_link: "Продолжить",

      // Navigation & Footer
      nav_account: "Аккаунт",
      footer_account: "Личный кабинет",
      footer_about: "О сервисе",
      footer_privacy: "Конфиденциальность",
      footer_terms: "Условия",
      footer_security: "Безопасность",
      nav_privacy: "Конфиденциальность",
      nav_terms: "Условия использования",
      nav_security: "Безопасность",
      nav_about: "О сервисе",

      // Account Dashboard
      account_title: "Личный кабинет",
      account_user_label: "Пользователь",
      account_logout_btn: "Выйти",
      account_login_title: "Личный кабинет mctl-alice",
      account_login_desc: "Войдите через Яндекс ID, чтобы управлять подключениями AI-ассистентов, интеграцией с колонками и сохранёнными данными.",
      btn_login_yandex: "Войти через Яндекс ID",
      account_status_label: "Статус",
      account_quasar_title: "Голосовое управление колонками (Quasar)",
      account_quasar_status_connected: "Подключено (доступны произвольные фразы и команды)",
      account_quasar_status_not_configured: "Не настроено",
      account_quasar_disconnect_btn: "Отключить Quasar",
      account_quasar_setup_btn: "Настроить Quasar Cookie (QR)",
      account_mcp_title: "Подключённые AI-клиенты (MCP)",
      account_mcp_no_clients: "Нет активных подключений ассистентов (Claude, ChatGPT, Codex).",
      account_th_client: "Клиент",
      account_th_scope: "Разрешения",
      account_th_connected: "Подключен",
      account_th_action: "Действие",
      account_btn_revoke: "Отозвать",
      account_danger_title: "Опасная зона: удаление аккаунта",
      account_danger_desc: "Вы можете полностью удалить все данные своей учётной записи из mctl-alice. Будут немедленно отозваны все MCP-токены, удалены сохранённые зашифрованные токены Яндекса, сессии и прокси-сценарии.",
      account_delete_all_btn: "Удалить все мои данные",
      account_btn_home: "← На главную",

      // About Page
      about_title: "О сервисе mctl-alice",
      about_subtitle: "MCP-сервер и мост для подключения ИИ-ассистентов к Умному дому и колонкам Яндекса.",
      about_arch_title: "Архитектура и изоляция",
      about_arch_desc: "Сервис работает в многопользовательском (multi-tenant) режиме. Учетные данные и токены пользователей хранятся в зашифрованном виде (AES-256-GCM) с привязкой к идентификатору пользователя в качестве AAD (Additional Authenticated Data). Эта привязка не даёт использовать зашифрованное значение одного аккаунта в другом. Ключ шифрования у всех аккаунтов общий, поэтому доступ между ними разграничивает код сервиса.",
      about_operator_title: "Контакты",
      about_operator_desc: "<strong>Поддержка:</strong> <a href=\"mailto:support@mctl.ai\">support@mctl.ai</a><br><strong>Безопасность:</strong> <a href=\"mailto:security@mctl.ai\">security@mctl.ai</a>",
      about_license_title: "Открытый исходный код",
      about_license_desc: "mctl-alice разрабатывается как открытое ПО под лицензией Apache 2.0. Вы можете развернуть собственный экземпляр сервиса на своем сервере или в локальной сети. Исходный код доступен в <a href=\"https://github.com/mctlhq/mctl-alice\" target=\"_blank\" rel=\"noopener\">репозитории GitHub</a>.",

      // Privacy Policy Page
      privacy_title: "Политика конфиденциальности",
      privacy_version: "Обновлено 6 ноября 2026",
      privacy_sec1_title: "1. Собираемые данные",
      privacy_sec1_desc: "<p class=\"s-2a0ca8\">Что мы храним, зачем и как долго:</p><ul class=\"s-a0190f\"><li><strong>Аккаунт:</strong> Яндекс UID, логин и отображаемое имя. Хранятся, пока вы не удалите аккаунт.</li><li><strong>Доступ к Яндексу:</strong> OAuth access и refresh токены Яндекса и, если вы подключили Quasar, cookie веб-сессии Яндекса. Зашифрованы AES-256-GCM, хранятся до удаления аккаунта (cookie — до отключения Quasar).</li><li><strong>Доступ ИИ-клиентов:</strong> регистрации клиентов (название и адреса возврата), коды авторизации (действуют 5 минут) и токены MCP (действуют 30 дней). Коды и токены хранятся только в виде SHA-256 хешей.</li><li><strong>Вход и сессии:</strong> сессия личного кабинета (действует 30 дней, хранится как хеш) и временные записи входа, согласия и QR (действуют 5–10 минут). Истёкшие коды, токены, сессии и временные записи удаляются в течение 6 часов.</li><li><strong>Счётчик вызовов:</strong> число вызовов инструментов за день по каждому аккаунту, для статистики сервиса. Удаляется вместе с аккаунтом.</li><li><strong>Сценарии колонок:</strong> идентификаторы сценариев <code>mctl-*</code>, которые сервис создал в вашем Умном доме, чтобы удалить их при отключении.</li><li><strong>Телеметрия устройств:</strong> в облачном режиме не собирается. Показания, записанные до 21 октября 2026 года, удаляются автоматически через 30 дней после записи.</li><li><strong>Аналитика посещаемости:</strong> для подсчёта просмотров страниц сервис использует собственную инсталляцию Umami на <code>stats.mctl.ai</code>. Umami не использует cookie и не хранит IP-адрес в открытом виде: идентификатор сессии вычисляется из IP-адреса и данных браузера с солью, которая меняется раз в месяц. Сохраняются адрес страницы, источник перехода, браузер, ОС, устройство, размер экрана, язык, а также страна, регион и город, определённые по IP-адресу. Записи удаляются через 2 года. Третьим лицам эти данные не передаются.</li></ul><p class=\"s-2a0ca8\">Данные хранятся в PostgreSQL на серверах Hetzner в Германии. Ежедневные резервные копии хранятся 14 дней в Cloudflare R2. Трафик к сайту проходит через Cloudflare. Мы не продаём данные и не передаём их никому, кроме этих провайдеров инфраструктуры и самого Яндекса, к API которого идут ваши запросы.</p>",
      privacy_sec2_title: "2. Модель угроз и защита данных (Threat Model)",
      privacy_sec2_desc: "<strong>Шифрование at-rest:</strong> Все upstream токены и cookies хранятся в зашифрованном виде с алгоритмом AES-256-GCM. В качестве дополнительных аутентифицированных данных (AAD) используется User ID, что исключает перекрестную подмену токенов между аккаунтами.<br><br><strong>Честное раскрытие архитектурных границ:</strong> В силу архитектуры протокола MCP наш сервер выступает доверенным прокси-исполнителем между ИИ-клиентом и API Яндекса. В момент вызова инструмента токен расшифровывается в оперативной памяти процесса для выполнения запроса к Yandex API. Мы не заявляем о так называемом «Zero-Knowledge», так как любой серверный прокси неизбежно обрабатывает запрос в памяти.",
      privacy_sec3_title: "3. Особенности работы с колонками (Yandex Quasar)",
      privacy_sec3_desc: "Чтобы колонка произнесла фразу или выполнила команду, сервис создаёт в вашем Умном доме сценарий <code>mctl-*</code> для этой колонки и переиспользует его. Сервис удаляет сценарии, когда вы отключаете Quasar или удаляете аккаунт. Если Яндекс не выполнит удаление, сценарий останется в вашем Умном доме, и его можно удалить там вручную. Текст фраз и команд передаётся Яндексу и обрабатывается по политике конфиденциальности ООО «Яндекс».",
      privacy_sec4_title: "4. Полное удаление данных (Right to Erasure)",
      privacy_sec4_desc: "Вы можете в любой момент отозвать доступ ИИ-клиентов и удалить аккаунт в <a href=\"/account\">Личном кабинете</a>. При удалении мы сразу стираем из рабочей базы аккаунт, токены, сессии и cookie и удаляем созданные сервисом сценарии в вашем Умном доме. В резервных копиях данные остаются до истечения срока их хранения, около 14 дней. Отозвать доступ сервиса со стороны Яндекса можно в настройках Яндекс ID, в разделе доступов приложений.",
      privacy_sec5_title: "5. Кто управляет сервисом",
      privacy_sec5_desc: "Сервисом управляет Dmitrii Mashkov. Вопросы о ваших данных и запросы на их удаление или копию присылайте на <a href=\"mailto:support@mctl.ai\">support@mctl.ai</a>.",

      // Terms of Service Page
      terms_title: "Условия использования",
      terms_version: "Обновлено 6 ноября 2026",
      terms_sec1_title: "1. Статус сервиса (Бета)",
      terms_sec1_desc: "Сервис mctl-alice предоставляется на условиях «как есть» (as is). Мы прилагаем все усилия для обеспечения высокой доступности и стабильности, однако не гарантируем бесперебойную работу сторонних API Яндекса или AI-провайдеров.",
      terms_sec2_title: "2. Ответственность за физические устройства",
      terms_sec2_desc: "Вы несете полную ответственность за любые действия, которые ИИ-ассистент производит в вашем умном доме (включение/выключение обогревателей, электроприборов, розеток, замков). Мы категорически не рекомендуем подключать к управлению ИИ критически опасные приборы без физических термопредохранителей и автоматических выключателей.",
      terms_sec3_title: "3. Ограничения и лимиты (Fair Use)",
      terms_sec3_desc: "Запрещается использование сервиса для спама, DDoS-атак, сканирования уязвимостей или попыток несанкционированного доступа к чужим тенантам. Исключение: исследования безопасности по правилам нашей Политики безопасности. Действуют автоматические ограничения по количеству запросов в минуту (rate limiting).",

      // Security Page
      security_title: "Политика безопасности и раскрытия уязвимостей",
      security_lead: "Vulnerability Disclosure Policy & Safe Harbor",
      security_sec1_title: "Safe Harbor для исследователей",
      security_sec1_desc: "Мы приветствуем добросовестные исследования безопасности mctl-alice и не будем предпринимать юридических действий против исследователей, которые соблюдают эти правила. Тестируйте только на собственных аккаунтах и устройствах. Не получайте доступ к чужим данным и не изменяйте их; если такие данные оказались у вас случайно, прекратите просмотр, сообщите нам и удалите их. Не проводите DoS-атаки, рассылку спама и социальную инженерию. Сообщите об уязвимости нам и дайте разумное время на исправление до публичного раскрытия. Это обещание касается только нашего сервиса: на системы Яндекса, Cloudflare и других компаний оно не распространяется, и разрешить их тестирование мы не можем.",
      security_sec2_title: "Канал связи",
      security_sec2_desc: "Для сообщений об уязвимостях используйте выделенный адрес: <a href=\"mailto:security@mctl.ai\"><strong>security@mctl.ai</strong></a>.<br>Мы стараемся отвечать на первичные обращения в течение 24 часов.",
      security_sec3_title: "Применяемые меры защиты",
      security_sec3_desc: "<li>Строгое шифрование токенов (AES-256-GCM) с аутентификацией каждого шифротекста.</li><li>Защита от SSRF при загрузке метаданных OAuth-клиента: внутренние и служебные адреса не запрашиваются.</li><li>Заголовки безопасности: Content-Security-Policy, X-Frame-Options: DENY, HSTS.</li><li>Регулярное автоматизированное сканирование зависимостей и тесты изоляции тенантов.</li>",

      // Quasar Cookie Page Additions
      cookie_scenario_heading: "Важно о приватности и хранении команд:",
      cookie_scenario_disclosure: "Воспроизведение произвольного текста (TTS) и выполнение голосовых команд через Quasar происходит путём создания сценариев в вашем умном доме Яндекс. Текст и параметры команды передаются на серверы Яндекса и сохраняются в истории сценариев вашего аккаунта. mctl-alice создаёт по одному сценарию mctl-* на колонку и переиспользует его. Сервис удаляет сценарии, когда вы отключаете Quasar или удаляете аккаунт. Если Яндекс не выполнит удаление, сценарий останется в вашем Умном доме, и его можно удалить там вручную.",
      cookie_scenario_ack: "Я понимаю, что команды Quasar сохраняются в истории сценариев Яндекс",
      // Site navigation, setup guide and 404
      skip_link: "Перейти к содержимому",
      nav_main_label: "Основное меню",
      nav_menu_label: "Меню",
      theme_toggle_label: "Переключить тему оформления",
      nav_setup: "Подключение",
      footer_setup: "Подключение",
      hero_connect_btn: "Подключить ассистента",
      setup_more_link: "Как подключить Алису к ChatGPT или Claude: пошаговая инструкция →",
      setup_page_title: "Как подключить Алису к ChatGPT и Claude через MCP | mctl-alice",
      setup_page_description: "Пошагово: добавьте MCP-адрес в ChatGPT или Claude, войдите через Яндекс ID, выберите разрешения и проверьте список устройств «Дома с Алисой».",
      about_page_description: "О сервисе mctl-alice: независимый открытый MCP-сервер для интеграции голосового ассистента Алиса и умного дома Яндекса с искусственным интеллектом.",
      security_page_description: "Политика безопасности и архитектура авторизации mctl-alice: OAuth 2.1, PKCE, шифрование токенов в покое и модель изолированных разрешений.",
      setup_page_h1: "Как подключить Алису и Яндекс Станцию к ChatGPT или Claude",
      setup_page_lead: "mctl-alice — независимый MCP-сервер: он подключает Яндекс Станцию и устройства из «Дома с Алисой» к ChatGPT или Claude. Добавьте адрес сервера, войдите через Яндекс ID и выберите разрешения. После подключения ассистент сможет показывать устройства и выполнять разрешённые действия.",
      setup_prerequisites_title: "Что понадобится",
      setup_prerequisites_desc: "Нужны Яндекс Станция или устройства, уже добавленные в «Дом с Алисой», и доступ к тому же аккаунту Яндекса. Используйте ChatGPT, Claude или Codex с возможностью добавления удалённого MCP-сервера. Для просмотра устройств достаточно разрешения iot:view. Quasar не нужен для этой первой проверки.",
      setup_check_title: "Первая проверка без управления устройствами",
      setup_check_desc: "После авторизации попросите ассистента: «Покажи мои устройства умного дома». Он должен вызвать alice_list_devices и показать устройства из вашего аккаунта Яндекса. Если список пуст, проверьте, что вошли в тот же аккаунт, где настроен «Дом с Алисой», и выдали iot:view. Для управления устройствами отдельно разрешите iot:control; речь и текстовые команды на колонках требуют необязательного подключения Quasar.",
      setup_tested_title: "Проверенные клиенты",
      setup_tested_list: "<li><strong>ChatGPT</strong>: откройте <em>Plugins</em> (chatgpt.com/plugins), нажмите <em>«+»</em>, выберите добавление custom MCP-сервера и вставьте MCP URL. ChatGPT сам откроет вход через Яндекс ID.</li><li><strong>Claude</strong> (claude.ai и Claude Desktop): <em>Customize → Connectors → «+» → Add custom connector</em>, вставьте MCP URL и нажмите <em>Add</em>, затем <em>Connect</em>.</li><li><strong>Codex</strong>: выполните в терминале первую команду ниже, и Codex сам откроет вход через Яндекс ID. Если окно входа не открылось, выполните вторую. Расширение Codex для IDE и приложение ChatGPT для компьютера берут ту же настройку.</li>",
      setup_voice_faq_title: "Частый вопрос: заменяет ли это Алису на ChatGPT?",
      setup_voice_faq_desc: "Нет, сервис не меняет прошивку колонки. Яндекс Станция продолжает штатно работать с Алисой. При этом ваш внешний ИИ-ассистент (ChatGPT, Claude) получает возможность видеть устройства умного дома и управлять ими, а при подключённом Quasar — передавать на колонку фразы для озвучивания (TTS) и текстовые команды.",
      setup_chatgpt_faq_title: "Подключение ChatGPT к Яндекс Станции и колонкам с Алисой",
      setup_chatgpt_faq_desc: "Чтобы ChatGPT мог управлять устройствами и воспроизводить речь на колонках Яндекс Станция, добавьте сервер <code class=\"mcp-url-slot\">" + mcpUrl + "</code> в ChatGPT. Для просмотра и управления умным домом достаточно войти через Яндекс ID. Если требуется озвучивать ответы через колонку (TTS) или отдавать ей голосовые команды, подключите Quasar в <a href=\"/account\">личном кабинете</a>.",
      setup_other_title: "Конфигурации для других MCP-клиентов",
      setup_other_desc: "Другие клиенты, которые подключают удалённые MCP-серверы с авторизацией OAuth 2.1 (Claude Code, Cursor, Windsurf, Zed), должны подойти, но мы их не проверяли. Скопируйте нужный формат:",
      setup_walk_title: "Как это проходит",
      setup_walk_list: "<li>Вы добавляете MCP URL, и ассистент открывает окно входа.</li><li>Вы входите через Яндекс ID и разрешаете mctl-alice доступ к Умному дому.</li><li>На странице согласия вы видите, какой ассистент просит доступ, и можете снять лишние разрешения: <code>iot:view</code> (смотреть устройства), <code>iot:control</code> (управлять ими), <code>quasar</code> (речь и текстовые команды на колонках).</li><li>Вы возвращаетесь в ассистента и пишете, например: «Какие у меня колонки?» или «Выключи весь свет на кухне».</li><li>По желанию подключаете Quasar в <a href=\"/account\">личном кабинете</a>, чтобы колонки могли произносить фразы и выполнять текстовые команды. Без него остальные функции работают.</li>",
      setup_data_title: "Ваши данные и как отозвать доступ",
      setup_data_list: "<li><strong>История устройств.</strong> Облачный сервис не собирает и не хранит историю состояний устройств, включать её не нужно. Инструмент <code>alice_get_device_history</code> здесь новых данных не возвращает.</li><li><strong>Ваши данные.</strong> Что хранится и сколько, перечислено в <a href=\"/privacy\">политике конфиденциальности</a>. Кнопки выгрузки нет. Чтобы получить копию сведений о вашем аккаунте, напишите на <a href=\"mailto:support@mctl.ai\">support@mctl.ai</a>.</li><li><strong>Отключить ассистента.</strong> В <a href=\"/account\">личном кабинете</a> нажмите «Отозвать» рядом с ассистентом: его токены перестанут работать сразу.</li><li><strong>Отключить Quasar.</strong> Кнопка в личном кабинете удаляет сохранённую веб-сессию и сценарии <code>mctl-*</code>, созданные сервисом.</li><li><strong>Удалить всё.</strong> «Удалить все мои данные» в личном кабинете стирает аккаунт, токены, сессии и сценарии <code>mctl-*</code>.</li><li><strong>На стороне Яндекса.</strong> Удаление в mctl-alice стирает наши копии ключей, но не отзывает их у Яндекса. Доступ приложения и веб-сессию, созданную входом по QR, можно отозвать в <a href=\"https://id.yandex.ru/security\" target=\"_blank\" rel=\"noopener\">Яндекс ID</a>.</li>",
      setup_btn_account: "Личный кабинет",
      notfound_page_title: "mctl-alice — Страница не найдена",
      notfound_title: "Страница не найдена",
      notfound_desc: "Такой страницы нет. Возможно, ссылка устарела или в адресе опечатка."
    },
    en: {
      meta_title: "Alice MCP — Yandex Station & Smart Home Control | mctl-alice",
      meta_desc: "Hosted Model Context Protocol (MCP) server for Yandex Station and Alice smart home. Voice commands via text, music, volume, and TTS via Claude and Cursor.",
      nav_login: "Sign In (OAuth)",
      nav_cookie: "Quasar Cookie",
      nav_github: "GitHub",
      hero_eyebrow: "Model Context Protocol",
      hero_title: "Voice Control for Yandex Station<br>& Smart Home for AI Assistants",
      hero_lead: "mctl-alice connects your AI assistants (Claude, ChatGPT and other MCP clients) to Yandex Station smart speakers and smart home devices. Speak arbitrary text (TTS), simulate voice commands via text, adjust volume, control music playback, and run routines.",
      meta_og_image_alt: "mctl-alice: AI assistants for Alice speakers and Yandex Smart Home",
      jsonld_description: "Alice MCP: a Model Context Protocol server for Yandex Station speakers and smart home",
      hero_copy_idle: "Copy MCP URL",
      hero_copy_done: "Copied!",
      hero_login_btn: "Log in with Yandex",
      stats_calls: "Tool calls",
      stats_accounts: "Connected an assistant",
      stats_by: "Connected via",
      stats_other: "Others",
      stats_active: "Active last 30 days",
      stats_online: "Sessions online now",
      features_title: "Capabilities",
      features_subtitle: "All key interaction scenarios with the Alice voice assistant available as standard MCP tools.",
      card_cmd_title: "Voice Command Simulation",
      card_cmd_desc: "Execute any command via text exactly as if spoken into the speaker's microphone: “Play jazz”, “What is the weather tomorrow”, “Turn off all lights”.",
      card_tts_title: "Arbitrary Speech (TTS)",
      card_tts_desc: "Vocalize arbitrary text through any chosen speaker. Ideal for voice notifications, reminders, morning briefings, and assistant answers.",
      card_vol_title: "Volume Control",
      card_vol_desc: "Precise volume adjustments from 1 to 10 for specific speakers, rooms, or default devices.",
      card_media_title: "Media Player Control",
      card_media_desc: "Pause, resume, stop playback, and jump to next or previous track in Yandex Music.",
      card_discovery_title: "Smart Home Discovery",
      card_discovery_desc: "Automatically discover all speakers, rooms, groups, and smart home appliances along with capability details.",
      card_scenarios_title: "Automation Scenarios",
      card_scenarios_desc: "Instantly trigger pre-configured Yandex Smart Home routines by name or ID (“Good Morning”, “Leaving Home”, “Movie Time”).",
      tools_title: "MCP Tools",
      tools_subtitle: "Set of tools exposed by the mctl-alice server. Your AI assistant invokes them automatically during conversation.",
      th_tool: "Tool",
      th_desc: "Purpose",
      th_params: "Parameters",
      th_action: "Action",
      badge_read: "read",
      badge_control: "control",
      badge_scenario: "routine",
      desc_devices: "List all speakers, rooms, and smart devices.",
      desc_cmd: "Execute voice command as text (direct speech simulation).",
      desc_say: "Synthesize arbitrary speech through the speaker (TTS messages).",
      desc_vol: "Set speaker volume from 1 to 10.",
      desc_media: "Media player control: play, pause, stop, next, prev.",
      desc_scenario: "Run smart home routine by name or ID.",
      prompts_title: "Sample Assistant Prompts",
      prompts_subtitle: "Once connected, converse naturally with your AI assistant using everyday language.",
      prompt_1: "<strong>“What Alice speakers do I have and in which rooms?”</strong> — assistant invokes <code>alice_list_devices</code> and lists their names and locations.",
      prompt_2: "<strong>“Play jazz on the living room speaker”</strong> — assistant simulates the voice command for the living room station via <code>alice_send_command</code>.",
      prompt_3: "<strong>“Set kitchen volume to 4”</strong> — <code>alice_set_volume</code> changes the volume on the target device.",
      prompt_4: "<strong>“Announce on the nursery speaker that dinner is ready”</strong> — <code>alice_say_phrase</code> vocalizes speech through the selected station.",
      prompt_5: "<strong>“Pause the music”</strong> — <code>alice_media_control</code> pauses current playback.",
      prompt_6: "<strong>“Trigger the Good Night routine”</strong> — <code>alice_trigger_scenario</code> activates the evening routine.",
      ecosystem_title: "Build more with MCTL",
      ecosystem_subtitle: "Connect more tools to your AI assistant or deploy your own services.",
      ecosystem_telegram_title: "Telegram for AI assistants",
      ecosystem_telegram_desc: "Connect Telegram to Claude and ChatGPT through MCP to work with chats and messages.",
      ecosystem_platform_title: "MCTL developer platform",
      ecosystem_platform_desc: "Deploy your services to Kubernetes with GitOps, Vault secrets and MCP tools.",
      ecosystem_docs_title: "MCTL platform documentation",
      ecosystem_docs_desc: "Explore platform setup, service deployment and MCP integrations.",
      setup_title: "Setup Guide",
      setup_subtitle: "Three simple steps to connect with your favorite AI clients.",
      setup_step1_title: "Step 1. Add connector to your AI assistant:",
      setup_step1_endpoint_label: "Use the public endpoint:",
      setup_step1_claude: "• <strong>Claude.ai</strong>: go to <em>Customize → Connectors → “+” → Add custom connector</em>, paste URL <code class=\"mcp-url-slot\">" + mcpUrl + "</code> (or SSE: <code class=\"sse-url-slot\">" + sseUrl + "</code>) and click <em>Add</em>.",
      setup_step1_chatgpt: "• <strong>ChatGPT</strong>: open <em>Plugins</em> (chatgpt.com/plugins), click <em>“+”</em> and choose to add a custom MCP server, enter URL <code class=\"mcp-url-slot\">" + mcpUrl + "</code>. The server supports RFC 8414 &amp; OAuth 2.1 — ChatGPT will guide you through Yandex authorization.",
      setup_step2_title: "Step 2. Log in with Yandex (OAuth):",
      setup_step2_desc: "When connecting via ChatGPT or Claude.ai, the Yandex login window opens automatically. You can also sign in ahead of time at <a href=\"/auth/login\">/auth/login</a> to link your smart home access token to your MCP session.",
      setup_step3_title: "Step 3 (Optional). Configure Quasar Cookie for dynamic TTS:",
      setup_step3_desc: "The official Yandex Smart Home API controls devices and runs scenarios. For text-to-speech (TTS) and arbitrary text commands, connect the unofficial Quasar API at <a href=\"/auth/cookie\">/auth/cookie</a>: it uses your Yandex web session.",
      faq_title: "Frequently Asked Questions",
      faq_q1: "Is it safe to connect smart home through mctl-alice?",
      faq_a1: "Sign-in uses OAuth 2.1 with PKCE. Yandex tokens are stored encrypted (AES-256-GCM), and AI client tokens only as hashes. Smart home devices are controlled through the official Yandex Smart Home API. Speech and text commands on speakers go through Quasar, an unofficial API used by the Yandex web interface. You connect it only if you choose to, and it can stop working without notice.",
      faq_q2: "Which Yandex Station models are supported?",
      faq_a2: "All current models are supported: Yandex Station Max, Station Midi, Station 2, Station Lite, Station Mini, Station Duo Max, as well as third-party hardware powered by Alice.",
      faq_q3: "What is the difference between IoT API and Quasar API?",
      faq_a3: "The Yandex Smart Home API is official and documented: it lists and controls devices, their state and scenarios. Quasar is an unofficial internal API used by the Yandex web interface. It needs your Yandex web session, and it is what powers text-to-speech (TTS) and text commands. Yandex does not support Quasar for third-party services, and the session grants broader access than OAuth, so connect it only if you need these features.",
      faq_q4: "Can I control smart home devices from other brands?",
      faq_a4: "Yes! Any device (lights, plugs, relays, robot vacuums, ACs) connected to your smart home in the 'Home with Alice' app can be controlled via command simulation and routines.",
      faq_q5: "How do I connect Alice to ChatGPT?",
      faq_a5: "In ChatGPT, open custom integrations (Plugins / Custom MCP) and enter the server address: <code>https://alice.mctl.ai/mcp</code>. Sign in with Yandex ID and grant access to your devices. Afterwards, ChatGPT can answer questions about your smart home and control it. Step-by-step instructions are in the <a href=\"/setup\">setup guide</a>.",
      faq_q6: "How do I connect a Yandex Station to ChatGPT to play spoken responses?",
      faq_a6: "To control speakers and play speech, connect the Quasar mode in your <a href=\"/account\">account area</a>. This allows ChatGPT to speak phrases through any Yandex Station via <code>alice_say_phrase</code> (TTS) or run voice commands via <code>alice_send_command</code>.",
      footer_part: "mctl-alice is part of the <a href=\"https://mctl.ai\" target=\"_blank\" rel=\"noopener\">mctl</a> platform. An independent project, not affiliated with or endorsed by Yandex; Yandex, Alice and Yandex Station are trademarks of their respective owners.",
      nav_home: "Home",
      cookie_page_title: "mctl-alice — Quasar Cookie Setup",
      cookie_title: "mctl-alice — Quasar Setup (Dynamic Voice & Commands)",
      cookie_lead: "The official Yandex Smart Home API cannot speak arbitrary text (TTS) or run text commands on Alice speakers without pre-created scenarios.<br>Quasar is an unofficial API used by the Yandex web interface. It connects through your Yandex web session and unlocks speech synthesis and arbitrary commands on all your speakers. The session grants broader access than OAuth, and Yandex can change this API without notice.",
      cookie_instructions_title: "Setup Instructions:",
      cookie_step1: "Open <a href=\"https://yandex.ru/iot\" target=\"_blank\" rel=\"noopener\">yandex.ru/iot</a> or <a href=\"https://yandex.ru\" target=\"_blank\" rel=\"noopener\">yandex.ru</a> in your browser under your Yandex account.",
      cookie_step2: "Open Developer Tools (press <code>F12</code> or <code>Cmd + Option + I</code> on Mac).",
      cookie_step3: "Switch to <strong>Application</strong> (or <strong>Storage</strong>) → <strong>Cookies</strong> → <code>https://yandex.ru</code>.",
      cookie_step4: "Locate the row with cookie <code>Session_id</code> and copy its value (or copy the entire Cookie header string).",
      cookie_step5: "Paste into the input field below and click <strong>Save and verify</strong>.",
      cookie_label: "Cookie Value (Session_id):",
      cookie_placeholder: "Session_id=3:17... or Session_id value",
      cookie_btn_save: "Save and verify",
      cookie_btn_home: "Back to Home",
      cookie_qr_title: "Quick Setup via QR Code (Recommended)",
      cookie_qr_desc: "Scan the QR code with your phone camera or Yandex app. Your session will be configured automatically without searching for cookies.",
      cookie_qr_waiting: "Waiting for QR code scan...",
      cookie_qr_mobile_btn: "Open in Yandex App",
      cookie_qr_refresh: "Refresh QR code",
      cookie_qr_success: "Authorization successful! Quasar Cookie configured automatically.",
      cookie_qr_expired: "QR code expired. Click 'Refresh QR code'.",
      cookie_qr_start: "Show the sign-in QR code",
      cookie_qr_scope_title: "QR sign-in grants more than OAuth sign-in",
      cookie_qr_scope_desc: "OAuth gives the service access to the smart home API only. QR sign-in hands the service a web session cookie of your Yandex account (Session_id), which it uses for the unofficial Quasar API: speech synthesis and speaker commands. The cookie is stored encrypted until you disconnect Quasar or delete your account.",
      cookie_manual_toggle: "Or configure manually via DevTools...",
      callback_success_page_title: "mctl-alice — Authorization Successful",
      callback_success_title: "mctl-alice — Successful Sign In",
      callback_success_msg: "Your Yandex account is connected: mctl-alice can now access your Smart Home. Go back to your AI assistant and ask it, for example, to list your devices.",
      callback_speakers_found: "Discovered speakers:",
      callback_no_speakers: "No speakers found in smart home, but token was obtained and saved successfully.",
      callback_btn_home: "Go to Home",
      callback_btn_cookie: "Configure Quasar Cookie",
      callback_btn_retry: "Try again",
      callback_error_page_title: "mctl-alice — Authorization Error",
      callback_error_title: "mctl-alice — Authorization Error",
      callback_status_obtaining: "Obtaining token...",
      callback_status_connecting: "Token obtained. Connecting to speakers...",
      callback_status_connected: "Success! Smart home connected to mctl-alice.",
      callback_status_token_missing: "Token not found in redirect URL.",
      oauth_consent_title: "Authorize Application",
      oauth_consent_lead: "Application is requesting access to your Alice MCP server",
      oauth_app_name: "Application:",
      oauth_redirect_uri: "Redirect URI:",
      oauth_scopes_title: "Requested permissions:",
      oauth_scope_view: "View rooms, smart devices, sensors and their state",
      oauth_scope_control: "Control devices: turn on and off, lights, volume, media, run scenarios",
      oauth_scope_quasar: "Speakers: say a phrase or run a voice command (needs a connected Quasar cookie)",
      oauth_account_label: "Yandex account (the smart home you are granting access to):",
      oauth_account_switch: "Wrong account? Sign out on your <a href=\"/account\" target=\"_blank\" rel=\"noopener\">account page</a> and start connecting from your AI client again.",
      oauth_whole_home: "Access covers the whole home: every device, room, scenario and speaker of this Yandex account, including ones added later. You cannot pick individual devices.",
      oauth_retention_title: "What is stored",
      oauth_retention_tokens: "The app receives an MCP token valid for 30 days; we store only its SHA-256 hash.",
      oauth_retention_yandex: "Your Yandex tokens (and the Quasar cookie, if you connected it) are stored encrypted with AES-256-GCM until you delete your account.",
      oauth_retention_revoke: "You can revoke the app's access or delete your account at any time on your account page; backups are kept for about 14 days.",
      oauth_btn_approve: "Authorize Access",
      oauth_btn_deny: "Cancel",
      oauth_continue_title: "Returning to the application",
      oauth_continue_lead: "You are being sent back to the application. If nothing happens, use the button.",
      oauth_continue_link: "Continue",

      // Navigation & Footer
      nav_account: "Account",
      footer_account: "Account",
      footer_about: "About",
      footer_privacy: "Privacy",
      footer_terms: "Terms",
      footer_security: "Security",
      nav_privacy: "Privacy",
      nav_terms: "Terms of Service",
      nav_security: "Security",
      nav_about: "About",

      // Account Dashboard
      account_title: "Account Dashboard",
      account_user_label: "User",
      account_logout_btn: "Log out",
      account_login_title: "mctl-alice Account Dashboard",
      account_login_desc: "Sign in with Yandex ID to manage AI assistant connections, speaker integration, and stored data.",
      btn_login_yandex: "Sign in with Yandex ID",
      account_status_label: "Status",
      account_quasar_title: "Voice Speaker Control (Quasar)",
      account_quasar_status_connected: "Connected (arbitrary phrases and commands enabled)",
      account_quasar_status_not_configured: "Not configured",
      account_quasar_disconnect_btn: "Disconnect Quasar",
      account_quasar_setup_btn: "Configure Quasar Cookie (QR)",
      account_mcp_title: "Connected AI Clients (MCP)",
      account_mcp_no_clients: "No active assistant connections (Claude, ChatGPT, Codex).",
      account_th_client: "Client",
      account_th_scope: "Permissions",
      account_th_connected: "Connected",
      account_th_action: "Action",
      account_btn_revoke: "Revoke",
      account_danger_title: "Danger Zone: Account Deletion",
      account_danger_desc: "You can completely delete all your account data from mctl-alice. All MCP tokens will be immediately revoked, and stored encrypted Yandex tokens, sessions, and proxy routines will be deleted.",
      account_delete_all_btn: "Delete all my data",
      account_btn_home: "← Back to Home",

      // About Page
      about_title: "About mctl-alice",
      about_subtitle: "Model Context Protocol (MCP) server and bridge connecting AI assistants to Yandex Smart Home and Alice speakers.",
      about_arch_title: "Architecture & Multi-Tenancy",
      about_arch_desc: "The service operates in multi-tenant mode. User credentials and upstream tokens are stored encrypted at-rest using AES-256-GCM with User ID bound as Additional Authenticated Data (AAD). That binding stops a ciphertext from one account being used under another. All accounts share one encryption key, so the service's code is what separates access between them.",
      about_operator_title: "Contacts",
      about_operator_desc: "<strong>Support:</strong> <a href=\"mailto:support@mctl.ai\">support@mctl.ai</a><br><strong>Security:</strong> <a href=\"mailto:security@mctl.ai\">security@mctl.ai</a>",
      about_license_title: "Open Source",
      about_license_desc: "mctl-alice is open source software distributed under the Apache 2.0 license. You can deploy your own private instance on your own server or local network. Source code is available in the <a href=\"https://github.com/mctlhq/mctl-alice\" target=\"_blank\" rel=\"noopener\">GitHub repository</a>.",

      // Privacy Policy Page
      privacy_title: "Privacy Policy",
      privacy_version: "Updated 6 November 2026",
      privacy_sec1_title: "1. Data We Collect",
      privacy_sec1_desc: "<p class=\"s-2a0ca8\">What we store, why, and for how long:</p><ul class=\"s-a0190f\"><li><strong>Account:</strong> Yandex UID, login and display name. Kept until you delete the account.</li><li><strong>Yandex access:</strong> Yandex OAuth access and refresh tokens and, if you connected Quasar, your Yandex web session cookie. Encrypted with AES-256-GCM, kept until you delete the account (the cookie until you disconnect Quasar).</li><li><strong>AI client access:</strong> client registrations (name and redirect addresses), authorization codes (valid for 5 minutes) and MCP tokens (valid for 30 days). Codes and tokens are stored only as SHA-256 hashes.</li><li><strong>Sign-in and sessions:</strong> the account page session (valid for 30 days, stored as a hash) and short-lived sign-in, consent and QR records (valid for 5–10 minutes). Expired codes, tokens, sessions and short-lived records are deleted within 6 hours.</li><li><strong>Call counter:</strong> the number of tool calls per day for each account, used for service statistics. Deleted with the account.</li><li><strong>Speaker scenarios:</strong> the ids of the <code>mctl-*</code> scenarios the service created in your Smart Home, so it can delete them when you disconnect.</li><li><strong>Device telemetry:</strong> not collected in the hosted service. Readings recorded before 21 October 2026 are deleted automatically 30 days after they were taken.</li><li><strong>Website analytics:</strong> to count page views, the service uses a self-hosted Umami instance at <code>stats.mctl.ai</code>. Umami does not use cookies and does not store IP addresses in the clear: a session id is derived from the IP address and browser details, with a salt that changes monthly. It stores the page address, referrer, browser, operating system, device, screen size and language, plus the country, region and city derived from the IP address. Records are deleted after 2 years. This data is not shared with third parties.</li></ul><p class=\"s-2a0ca8\">Data is stored in PostgreSQL on Hetzner servers in Germany. Daily backups are kept for 14 days in Cloudflare R2. Site traffic passes through Cloudflare. We do not sell data or share it with anyone other than these infrastructure providers and Yandex itself, whose API your requests go to.</p>",
      privacy_sec2_title: "2. Threat Model & Data Protection",
      privacy_sec2_desc: "<strong>Encryption At-Rest:</strong> All upstream credentials and cookies are encrypted with AES-256-GCM with the User ID used as Additional Authenticated Data (AAD), preventing cross-tenant substitution attacks.<br><br><strong>Architectural Disclosure:</strong> Under the MCP protocol architecture, our server acts as a trusted proxy between the AI client and the Yandex API. During a tool call, credentials are decrypted in volatile memory to make the outbound HTTPS request. We do not claim 'Zero-Knowledge', as any server-side proxy must process credentials in memory.",
      privacy_sec3_title: "3. Speaker Operations (Yandex Quasar)",
      privacy_sec3_desc: "To make a speaker say a phrase or run a command, the service creates one <code>mctl-*</code> scenario per speaker in your Smart Home and reuses it. The service deletes the scenarios when you disconnect Quasar or delete your account. If Yandex does not complete the deletion, a scenario stays in your Smart Home and you can remove it there. Phrase and command text is sent to Yandex and processed under the Yandex privacy policy.",
      privacy_sec4_title: "4. Right to Erasure",
      privacy_sec4_desc: "You can revoke AI client access and delete your account at any time on the <a href=\"/account\">Account</a> page. Deletion immediately removes the account, tokens, sessions and cookie from the live database and deletes the scenarios the service created in your Smart Home. Backups keep the data until they expire, about 14 days. To revoke the service on the Yandex side, use the app access settings of your Yandex ID.",
      privacy_sec5_title: "5. Who Operates the Service",
      privacy_sec5_desc: "The service is operated by Dmitrii Mashkov. Send questions about your data, and requests to delete or copy it, to <a href=\"mailto:support@mctl.ai\">support@mctl.ai</a>.",

      // Terms of Service Page
      terms_title: "Terms of Service",
      terms_version: "Updated 6 November 2026",
      terms_sec1_title: "1. Service Status (Beta)",
      terms_sec1_desc: "The mctl-alice service is provided 'as is'. While we strive for high availability and reliability, we do not guarantee uninterrupted availability of third-party Yandex or AI provider APIs.",
      terms_sec2_title: "2. Responsibility for Physical Devices",
      terms_sec2_desc: "You bear full responsibility for actions performed by AI assistants in your smart home (switching heaters, appliances, sockets, locks). We strongly advise against controlling hazardous equipment without physical thermal fuses and automatic circuit breakers.",
      terms_sec3_title: "3. Fair Use & Rate Limits",
      terms_sec3_desc: "Use of the service for spam, DDoS attacks, vulnerability scanning, or unauthorized access attempts against other tenants is strictly prohibited. Security research that follows our Security Policy is the exception. Automated request limits (rate limiting) are enforced.",

      // Security Page
      security_title: "Security Policy & Vulnerability Disclosure",
      security_lead: "Vulnerability Disclosure Policy & Safe Harbor",
      security_sec1_title: "Security Researcher Safe Harbor",
      security_sec1_desc: "We welcome good-faith security research on mctl-alice and will not pursue legal action against researchers who follow these rules. Test only on accounts and devices you own. Do not access or change other people's data; if you come across it by accident, stop, tell us and delete it. Do not run denial-of-service attacks, spam or social engineering. Report the vulnerability to us and allow reasonable time for a fix before public disclosure. This promise covers our service only: it does not extend to systems of Yandex, Cloudflare or other companies, and we cannot authorize testing them.",
      security_sec2_title: "Contact Channel",
      security_sec2_desc: "For vulnerability disclosures, contact us at: <a href=\"mailto:security@mctl.ai\"><strong>security@mctl.ai</strong></a>.<br>We aim to respond to initial inquiries within 24 hours.",
      security_sec3_title: "Applied Security Controls",
      security_sec3_desc: "<li>Rigorous token encryption (AES-256-GCM) with ciphertext authentication.</li><li>SSRF protection when fetching OAuth client metadata: internal and reserved addresses are never requested.</li><li>Hardened HTTP headers: Content-Security-Policy, X-Frame-Options: DENY, HSTS.</li><li>Automated dependency vulnerability audits and continuous multi-tenant isolation testing.</li>",

      // Quasar Cookie Page Additions
      cookie_scenario_heading: "Privacy and command history:",
      cookie_scenario_disclosure: "Arbitrary text-to-speech (TTS) playback and voice commands via Quasar work by dynamically generating routines in your Yandex Smart Home. The command text and parameters are sent to Yandex servers and recorded in your account routine history. mctl-alice creates one mctl-* routine per speaker and reuses it. The service deletes the routines when you disconnect Quasar or delete your account. If Yandex does not complete the deletion, a routine stays in your Smart Home and you can remove it there.",
      cookie_scenario_ack: "I understand that Quasar commands are recorded in my Yandex routine history",
      // Site navigation, setup guide and 404
      skip_link: "Skip to content",
      nav_main_label: "Main navigation",
      nav_menu_label: "Menu",
      theme_toggle_label: "Toggle color theme",
      nav_setup: "Connect",
      footer_setup: "Connect",
      hero_connect_btn: "Connect your assistant",
      setup_more_link: "How to connect Alice to ChatGPT or Claude: step-by-step guide →",
      setup_page_title: "How to connect Yandex Alice to ChatGPT and Claude via MCP | mctl-alice",
      setup_page_description: "Step by step: add the MCP URL in ChatGPT or Claude, sign in with Yandex ID, choose permissions and check the list of your Yandex Smart Home devices.",
      about_page_description: "About mctl-alice: independent open-source MCP server connecting Yandex Alice smart home to LLMs and AI assistants.",
      security_page_description: "Security architecture and authorization policy of mctl-alice: OAuth 2.1, PKCE, token encryption at rest, and granular permission boundaries.",
      setup_page_h1: "How to connect Alice and Yandex Station to ChatGPT or Claude",
      setup_page_lead: "mctl-alice is an independent MCP server: it connects Yandex Station and devices in Yandex Smart Home to ChatGPT or Claude. Add the server URL, sign in with Yandex ID and choose permissions. Once connected, the assistant can list devices and perform the actions you allow.",
      setup_prerequisites_title: "Before you connect",
      setup_prerequisites_desc: "You need a Yandex Station or devices already added to Yandex Smart Home, and access to the same Yandex account. Use ChatGPT, Claude or Codex with the ability to add a remote MCP server. The iot:view permission is enough to list devices. Quasar is not needed for this first check.",
      setup_check_title: "First check without controlling devices",
      setup_check_desc: "After signing in, ask the assistant: “Show my smart home devices.” It should call alice_list_devices and show the devices in your Yandex account. If the list is empty, check that you signed in to the account used by Yandex Smart Home and granted iot:view. Device control separately requires iot:control; speech and text commands on speakers require the optional Quasar connection.",
      setup_tested_title: "Tested clients",
      setup_tested_list: "<li><strong>ChatGPT</strong>: open <em>Plugins</em> (chatgpt.com/plugins), click <em>“+”</em>, choose to add a custom MCP server and paste the MCP URL. ChatGPT opens the Yandex ID sign-in for you.</li><li><strong>Claude</strong> (claude.ai and Claude Desktop): <em>Customize → Connectors → “+” → Add custom connector</em>, paste the MCP URL, click <em>Add</em>, then <em>Connect</em>.</li><li><strong>Codex</strong>: run the first command below in a terminal and Codex opens the Yandex ID sign-in for you. If no sign-in window opens, run the second one. The Codex IDE extension and the ChatGPT desktop app use the same configuration.</li>",
      setup_voice_faq_title: "Common question: does this replace Alice with ChatGPT?",
      setup_voice_faq_desc: "No, this service does not modify the speaker's firmware. The Yandex Station keeps working normally with Alice. Meanwhile, your external AI assistant (ChatGPT, Claude) can see your smart home devices and control them, and with Quasar connected it can send phrases for the speaker to say (TTS) and text commands.",
      setup_chatgpt_faq_title: "Connecting ChatGPT to Yandex Station and Alice speakers",
      setup_chatgpt_faq_desc: "To connect ChatGPT to your Yandex Station, add the MCP URL (<code class=\"mcp-url-slot\">" + mcpUrl + "</code>) in ChatGPT, sign in with your Yandex ID, and choose your permissions. For device control and scenarios, standard access is sufficient. If you want ChatGPT to play voice responses on your Yandex Station, connect Quasar in the account area to enable speech synthesis (TTS) and text commands.",
      setup_other_title: "Configurations for other MCP clients",
      setup_other_desc: "Other clients that connect to remote MCP servers with OAuth 2.1 authorization (Claude Code, Cursor, Windsurf, Zed) should work, but we have not tested them. Copy the configuration format below:",
      setup_walk_title: "What happens",
      setup_walk_list: "<li>You add the MCP URL and the assistant opens a sign-in window.</li><li>You sign in with Yandex ID and allow mctl-alice to access your Smart Home.</li><li>The consent page shows which assistant is asking, and you can untick permissions you do not want: <code>iot:view</code> (see devices), <code>iot:control</code> (control them), <code>quasar</code> (speech and text commands on speakers).</li><li>You go back to the assistant and write, for example: “Which speakers do I have?” or “Turn off all the lights in the kitchen”.</li><li>Optionally, connect Quasar on the <a href=\"/account\">account page</a> so speakers can say phrases and run text commands. Everything else works without it.</li>",
      setup_data_title: "Your data and how to revoke access",
      setup_data_list: "<li><strong>Device history.</strong> The hosted service does not collect or store device state history, so there is nothing to turn on. The <code>alice_get_device_history</code> tool returns no new data here.</li><li><strong>Your data.</strong> What is stored and for how long is listed in the <a href=\"/privacy\">privacy policy</a>. There is no export button. To get a copy of what we hold about your account, email <a href=\"mailto:support@mctl.ai\">support@mctl.ai</a>.</li><li><strong>Disconnect an assistant.</strong> On the <a href=\"/account\">account page</a>, click “Revoke” next to the assistant: its tokens stop working immediately.</li><li><strong>Disconnect Quasar.</strong> The button on the account page deletes the stored web session and the <code>mctl-*</code> scenarios the service created.</li><li><strong>Delete everything.</strong> “Delete all my data” on the account page erases your account, tokens, sessions and <code>mctl-*</code> scenarios.</li><li><strong>On the Yandex side.</strong> Deleting data in mctl-alice erases our copies of your keys but does not revoke them at Yandex. You can revoke the app's access and the web session created by the QR sign-in in <a href=\"https://id.yandex.ru/security\" target=\"_blank\" rel=\"noopener\">Yandex ID</a>.</li>",
      setup_btn_account: "Account",
      notfound_page_title: "mctl-alice — Page not found",
      notfound_title: "Page not found",
      notfound_desc: "There is no such page. The link may be outdated or the address may contain a typo."
    }
  };

  function applyLanguage(lang) {
    if (lang !== "ru" && lang !== "en") lang = "ru";
    var dict = translations[lang];
    if (!dict) return;

    root.setAttribute("lang", lang);
    try { localStorage.setItem("alice-lang", lang); } catch (e) {}

    // Update document title and meta description
    if (dict.meta_title && document.querySelector('meta[name="description"]')) {
      document.title = dict.meta_title;
    }
    var metaDesc = document.querySelector('meta[name="description"]');
    var pageDescKey = document.documentElement.getAttribute("data-page-description-key") || (metaDesc && metaDesc.getAttribute("data-page-description-key"));
    var targetDesc = (pageDescKey && dict[pageDescKey]) || dict.meta_desc;
    if (metaDesc && targetDesc) metaDesc.setAttribute("content", targetDesc);
    var ogDesc = document.querySelector('meta[property="og:description"]');
    if (ogDesc && targetDesc) ogDesc.setAttribute("content", targetDesc);
    var twDesc = document.querySelector('meta[name="twitter:description"]');
    if (twDesc && targetDesc) twDesc.setAttribute("content", targetDesc);

    // Update page titles if data-i18n exists on title or body
    var pageTitleKey = document.documentElement.getAttribute("data-page-title-key");
    if (pageTitleKey && dict[pageTitleKey]) {
      document.title = dict[pageTitleKey];
    }
    var ogTitle = document.querySelector('meta[property="og:title"]');
    var targetTitle = (pageTitleKey && dict[pageTitleKey]) || dict.meta_title;
    if (ogTitle && targetTitle) ogTitle.setAttribute("content", targetTitle);

    // Update copy button dataset
    if (copy) {
      copy.dataset.idle = dict.hero_copy_idle;
      copy.dataset.done = dict.hero_copy_done;
      if (!copyTimer) {
        copy.textContent = dict.hero_copy_idle;
      }
    }

    // Update text elements
    Array.prototype.forEach.call(document.querySelectorAll("[data-i18n]"), function (el) {
      var key = el.getAttribute("data-i18n");
      if (dict[key] !== undefined) {
        el.textContent = dict[key];
      }
    });

    // Update HTML elements
    Array.prototype.forEach.call(document.querySelectorAll("[data-i18n-html]"), function (el) {
      var key = el.getAttribute("data-i18n-html");
      if (dict[key] !== undefined) {
        el.innerHTML = dict[key];
      }
    });

    // Update placeholders
    Array.prototype.forEach.call(document.querySelectorAll("[data-i18n-placeholder]"), function (el) {
      var key = el.getAttribute("data-i18n-placeholder");
      if (dict[key] !== undefined) {
        el.setAttribute("placeholder", dict[key]);
      }
    });

    // Update aria-labels
    Array.prototype.forEach.call(document.querySelectorAll("[data-i18n-aria-label]"), function (el) {
      var key = el.getAttribute("data-i18n-aria-label");
      if (dict[key] !== undefined) {
        el.setAttribute("aria-label", dict[key]);
      }
    });

    // Update segmented lang switcher buttons
    Array.prototype.forEach.call(document.querySelectorAll(".lang-btn[data-lang]"), function (btn) {
      var btnLang = btn.getAttribute("data-lang");
      if (btnLang === lang) {
        btn.classList.add("is-active");
      } else {
        btn.classList.remove("is-active");
      }
      btn.setAttribute("aria-pressed", btnLang === lang ? "true" : "false");
    });

    // Update single lang toggle button label (shows the next language to switch to)
    var langBtn = document.getElementById("lang-toggle");
    if (langBtn) {
      langBtn.textContent = lang === "ru" ? "EN" : "RU";
      langBtn.setAttribute("aria-label", lang === "ru" ? "Switch language to English" : "Переключить язык на русский");
    }

    updateUrls();
  }

  // Expose globally for programmatic access and verification
  window.mctlAliceSetLanguage = applyLanguage;
  window.mctlAliceTranslations = translations;
  window.mctlAliceCurrentLang = function () {
    return root.getAttribute("lang") || "ru";
  };

  // Determine initial language
  var initialLang = "ru";
  try {
    var storedLang = localStorage.getItem("alice-lang");
    if (storedLang === "ru" || storedLang === "en") {
      initialLang = storedLang;
    }
  } catch (e) {}

  // Wire segmented lang buttons
  Array.prototype.forEach.call(document.querySelectorAll(".lang-btn[data-lang]"), function (btn) {
    btn.addEventListener("click", function () {
      var targetLang = btn.getAttribute("data-lang");
      if (targetLang) {
        applyLanguage(targetLang);
      }
    });
  });

  // Wire single toggle button fallback
  var singleLangBtn = document.getElementById("lang-toggle");
  if (singleLangBtn) {
    singleLangBtn.addEventListener("click", function () {
      var currentLang = root.getAttribute("lang") || "ru";
      var nextLang = currentLang === "ru" ? "en" : "ru";
      applyLanguage(nextLang);
    });
  }

  if (root.hasAttribute("data-lang-static")) {
    // The page is already rendered in its language at its own URL, and the
    // switcher is a pair of real links. The text is not touched here; a click
    // only records the choice so the account and sign-in pages, which have no
    // per-language URL, open in the same language.
    Array.prototype.forEach.call(document.querySelectorAll(".lang-switcher a[hreflang]"), function (link) {
      link.addEventListener("click", function () {
        try { localStorage.setItem("alice-lang", link.getAttribute("hreflang")); } catch (e) {}
      });
    });
    updateUrls();
  } else {
    applyLanguage(initialLang);
  }

  // ── Live usage numbers (home page only) ─────────────────────────────────
  // The strip stays hidden until the first successful answer, so a failed or
  // not-yet-ready /api/stats never shows zeros.
  var statsBox = document.getElementById("usage-stats");
  if (statsBox) {
    var fmt = function (n) {
      try { return new Intl.NumberFormat(root.lang === "en" ? "en-US" : "ru-RU").format(n); } catch (e) { return String(n); }
    };
    var setStat = function (id, n) {
      var el = document.getElementById(id);
      if (el && typeof n === "number" && isFinite(n)) el.textContent = fmt(n);
    };
    var loadStats = function () {
      if (document.hidden) return;
      fetch("/api/stats", { headers: { Accept: "application/json" }, cache: "no-cache" })
        .then(function (res) { return res.ok ? res.json() : null; })
        .then(function (d) {
          if (!d) return;
          setStat("stat-calls", d.toolCalls);
          setStat("stat-accounts", d.connectedAccounts);
          setStat("stat-active", d.activeUsers30d);
          setStat("stat-online", d.sessionsOnline);
          if (d.assistants) {
            setStat("stat-chatgpt", d.assistants.chatgpt);
            setStat("stat-claude", d.assistants.claude);
            setStat("stat-other", d.assistants.other);
          }
          statsBox.hidden = false;
        })
        .catch(function () {});
    };
    loadStats();
    setInterval(loadStats, 60000);
  }

  // ── Confirm before destructive forms ────────────────────────────────────
  // Forms carry data-confirm instead of inline onsubmit handlers, which the
  // Content-Security-Policy does not allow.
  document.addEventListener("submit", function (event) {
    var form = event.target;
    var message = form && form.getAttribute ? form.getAttribute("data-confirm") : null;
    if (message && !window.confirm(message)) event.preventDefault();
  });
})();
