
function escapeHtml(str: string): string {
  return str
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

export function renderAboutPage(baseUrl: string): string {
  return `
    <h1 data-i18n="about_title">О сервисе mctl-alice</h1>
    <p class="mx-hero-lead" data-i18n="about_subtitle">
      MCP-сервер и мост для подключения ИИ-ассистентов к Умному дому и колонкам Яндекса.
    </p>

    <section>
      <h2 data-i18n="about_arch_title">Архитектура и изоляция</h2>
      <p data-i18n="about_arch_desc">
        Сервис работает в многопользовательском (multi-tenant) режиме. Учетные данные и токены пользователей хранятся в зашифрованном виде (AES-256-GCM) с привязкой к идентификатору пользователя в качестве AAD (Additional Authenticated Data). Эта привязка не даёт использовать зашифрованное значение одного аккаунта в другом. Ключ шифрования у всех аккаунтов общий, поэтому доступ между ними разграничивает код сервиса.
      </p>
    </section>

    <section>
      <h2 data-i18n="about_operator_title">Контакты</h2>
      <p data-i18n-html="about_operator_desc">
        <strong>Поддержка:</strong> <a href="mailto:support@mctl.ai">support@mctl.ai</a><br>
        <strong>Безопасность:</strong> <a href="mailto:security@mctl.ai">security@mctl.ai</a>
      </p>
    </section>

    <section>
      <h2 data-i18n="about_license_title">Открытый исходный код</h2>
      <p data-i18n-html="about_license_desc">
        mctl-alice разрабатывается как открытое ПО под лицензией Apache 2.0. Вы можете развернуть собственный экземпляр сервиса на своем сервере или в локальной сети. Исходный код доступен в <a href="https://github.com/mctlhq/mctl-alice" target="_blank" rel="noopener">репозитории GitHub</a>.
      </p>
    </section>
  `;
}

export function renderPrivacyPage(baseUrl: string): string {
  return `
    <h1 data-i18n="privacy_title">Политика конфиденциальности</h1>
    <p class="mx-updated" data-i18n="privacy_version">Обновлено 6 ноября 2026</p>

    <section>
      <h2 data-i18n="privacy_sec1_title">Собираемые данные</h2>
      <div data-i18n-html="privacy_sec1_desc">
        <p>Что мы храним, зачем и как долго:</p><ul><li><strong>Аккаунт:</strong> Яндекс UID, логин и отображаемое имя. Хранятся, пока вы не удалите аккаунт.</li><li><strong>Доступ к Яндексу:</strong> OAuth access и refresh токены Яндекса и, если вы подключили Quasar, cookie веб-сессии Яндекса. Зашифрованы AES-256-GCM, хранятся до удаления аккаунта (cookie — до отключения Quasar).</li><li><strong>Доступ ИИ-клиентов:</strong> регистрации клиентов (название и адреса возврата), коды авторизации (действуют 5 минут) и токены MCP (действуют 30 дней). Коды и токены хранятся только в виде SHA-256 хешей.</li><li><strong>Вход и сессии:</strong> сессия личного кабинета (действует 30 дней, хранится как хеш) и временные записи входа, согласия и QR (действуют 5–10 минут). Истёкшие коды, токены, сессии и временные записи удаляются в течение 6 часов.</li><li><strong>Счётчик вызовов:</strong> число вызовов инструментов за день по каждому аккаунту, для статистики сервиса. Удаляется вместе с аккаунтом.</li><li><strong>Сценарии колонок:</strong> идентификаторы сценариев <code>mctl-*</code>, которые сервис создал в вашем Умном доме, чтобы удалить их при отключении.</li><li><strong>Телеметрия устройств:</strong> в облачном режиме не собирается. Показания, записанные до 21 октября 2026 года, удаляются автоматически через 30 дней после записи.</li><li><strong>Аналитика посещаемости:</strong> для подсчёта просмотров страниц сервис использует собственную инсталляцию Umami на <code>stats.mctl.ai</code>. Umami не использует cookie и не хранит IP-адрес в открытом виде: идентификатор сессии вычисляется из IP-адреса и данных браузера с солью, которая меняется раз в месяц. Сохраняются адрес страницы, источник перехода, браузер, ОС, устройство, размер экрана, язык, а также страна, регион и город, определённые по IP-адресу. Записи удаляются через 2 года. Третьим лицам эти данные не передаются.</li><li><strong>Аналитика инструкции.</strong> С вашего согласия мы суммарно считаем просмотры, успешные копирования адреса кнопкой, команды ручного копирования и начало входа через OAuth. Cookie с языком инструкции и категорией источника перехода действует до 30 минут. Она включает случайный ключ для отзыва согласия на сервере. Ключ не входит в метрики. Отдельная служебная cookie на срок до 30 дней позволяет проверять статус и отзывать согласие при общем IP-адресе. Она не даёт доступа к аккаунту. Для повтора отзыва отдельная cookie хранит ключ до 30 минут. Случайная метка в localStorage помогает согласовать выбор между вкладками. Она остаётся в браузере до отзыва согласия или очистки данных сайта и не передаётся нам. Если локальное хранилище переполнено, резервная cookie на срок до 30 дней отменяет ожидающие запросы согласия. Если удалить cookie не удалось, дополнительная cookie отказа на 30 минут блокирует аналитику. Отдельная локальная метка отзыва защищает от запоздалого включения и хранится до очистки данных сайта. Для проверки регистрации используется копия в sessionStorage. Копия может оставаться до закрытия вкладки. При регистрации мы сохраняем язык инструкции и категорию источника в аккаунте до отзыва согласия или удаления аккаунта, чтобы учитывать регистрации и первый вызов инструмента MCP. Чтобы прекратить сбор и удалить источник регистрации, войдите в свой аккаунт и нажмите «Отозвать согласие» в инструкции. Кнопка доступна и после истечения cookie.</li></ul><p>Данные хранятся в PostgreSQL на серверах Hetzner в Германии. Ежедневные резервные копии хранятся 14 дней в Cloudflare R2. Трафик к сайту проходит через Cloudflare. Мы не продаём данные и не передаём их никому, кроме этих провайдеров инфраструктуры и самого Яндекса, к API которого идут ваши запросы.</p>
      </div>
    </section>

    <section>
      <h2 data-i18n="privacy_sec2_title">Модель угроз и защита данных (Threat Model)</h2>
      <p data-i18n-html="privacy_sec2_desc">
        <strong>Шифрование at-rest:</strong> Все upstream токены и cookies хранятся в зашифрованном виде с алгоритмом AES-256-GCM. В качестве дополнительных аутентифицированных данных (AAD) используется User ID, что исключает перекрестную подмену токенов между аккаунтами.<br><br>
        <strong>Честное раскрытие архитектурных границ:</strong> В силу архитектуры протокола MCP наш сервер выступает доверенным прокси-исполнителем между ИИ-клиентом и API Яндекса. В момент вызова инструмента токен расшифровывается в оперативной памяти процесса для выполнения запроса к Yandex API. Мы не заявляем о так называемом «Zero-Knowledge», так как любой серверный прокси неизбежно обрабатывает запрос в памяти.
      </p>
    </section>

    <section>
      <h2 data-i18n="privacy_sec3_title">Особенности работы с колонками (Yandex Quasar)</h2>
      <p data-i18n-html="privacy_sec3_desc">
        Чтобы колонка произнесла фразу или выполнила команду, сервис создаёт в вашем Умном доме сценарий <code>mctl-*</code> для этой колонки и переиспользует его. Сервис удаляет сценарии, когда вы отключаете Quasar или удаляете аккаунт. Если Яндекс не выполнит удаление, сценарий останется в вашем Умном доме, и его можно удалить там вручную. Текст фраз и команд передаётся Яндексу и обрабатывается по политике конфиденциальности ООО «Яндекс».
      </p>
    </section>

    <section>
      <h2 data-i18n="privacy_sec4_title">Полное удаление данных (Right to Erasure)</h2>
      <p data-i18n-html="privacy_sec4_desc">
        Вы можете в любой момент отозвать доступ ИИ-клиентов и удалить аккаунт в <a href="/account">Личном кабинете</a>. При удалении мы сразу стираем из рабочей базы аккаунт, токены, сессии и cookie и удаляем созданные сервисом сценарии в вашем Умном доме. В резервных копиях данные остаются до истечения срока их хранения, около 14 дней. Отозвать доступ сервиса со стороны Яндекса можно в настройках Яндекс ID, в разделе доступов приложений.
      </p>
    </section>

    <section>
      <h2 data-i18n="privacy_sec5_title">Кто управляет сервисом</h2>
      <p data-i18n-html="privacy_sec5_desc">
        Сервисом управляет Dmitrii Mashkov. Вопросы о ваших данных и запросы на их удаление или копию присылайте на <a href="mailto:support@mctl.ai">support@mctl.ai</a>.
      </p>
    </section>
  `;
}

export function renderTermsPage(baseUrl: string): string {
  return `
    <h1 data-i18n="terms_title">Условия использования</h1>
    <p class="mx-updated" data-i18n="terms_version">Обновлено 6 ноября 2026</p>

    <section>
      <h2 data-i18n="terms_sec1_title">Статус сервиса (Бета)</h2>
      <p data-i18n="terms_sec1_desc">
        Сервис mctl-alice предоставляется на условиях «как есть» (as is). Мы прилагаем все усилия для обеспечения высокой доступности и стабильности, однако не гарантируем бесперебойную работу сторонних API Яндекса или AI-провайдеров.
      </p>
    </section>

    <section>
      <h2 data-i18n="terms_sec2_title">Ответственность за физические устройства</h2>
      <p data-i18n="terms_sec2_desc">
        Вы несете полную ответственность за любые действия, которые ИИ-ассистент производит в вашем умном доме (включение/выключение обогревателей, электроприборов, розеток, замков). Мы категорически не рекомендуем подключать к управлению ИИ критически опасные приборы без физических термопредохранителей и автоматических выключателей.
      </p>
    </section>

    <section>
      <h2 data-i18n="terms_sec3_title">Ограничения и лимиты (Fair Use)</h2>
      <p data-i18n="terms_sec3_desc">
        Запрещается использование сервиса для спама, DDoS-атак, сканирования уязвимостей или попыток несанкционированного доступа к чужим тенантам. Исключение: исследования безопасности по правилам нашей Политики безопасности. Действуют автоматические ограничения по количеству запросов в минуту (rate limiting).
      </p>
    </section>
  `;
}

export function renderSecurityPage(baseUrl: string): string {
  return `
    <h1 data-i18n="security_title">Политика безопасности и раскрытия уязвимостей</h1>
    <p class="mx-hero-lead" data-i18n="security_lead">Vulnerability Disclosure Policy &amp; Safe Harbor</p>

    <section>
      <h2 data-i18n="security_sec1_title">Safe Harbor для исследователей</h2>
      <p data-i18n="security_sec1_desc">
        Мы приветствуем добросовестные исследования безопасности mctl-alice и не будем предпринимать юридических действий против исследователей, которые соблюдают эти правила. Тестируйте только на собственных аккаунтах и устройствах. Не получайте доступ к чужим данным и не изменяйте их; если такие данные оказались у вас случайно, прекратите просмотр, сообщите нам и удалите их. Не проводите DoS-атаки, рассылку спама и социальную инженерию. Сообщите об уязвимости нам и дайте разумное время на исправление до публичного раскрытия. Это обещание касается только нашего сервиса: на системы Яндекса, Cloudflare и других компаний оно не распространяется, и разрешить их тестирование мы не можем.
      </p>
    </section>

    <section>
      <h2 data-i18n="security_sec2_title">Канал связи</h2>
      <p data-i18n-html="security_sec2_desc">
        Для сообщений об уязвимостях используйте выделенный адрес: <a href="mailto:security@mctl.ai"><strong>security@mctl.ai</strong></a>.<br>
        Мы стараемся отвечать на первичные обращения в течение 24 часов.
      </p>
    </section>

    <section>
      <h2 data-i18n="security_sec3_title">Применяемые меры защиты</h2>
      <ul data-i18n-html="security_sec3_desc">
        <li>Строгое шифрование токенов (AES-256-GCM) с аутентификацией каждого шифротекста.</li>
        <li>Защита от SSRF при загрузке метаданных OAuth-клиента: внутренние и служебные адреса не запрашиваются.</li>
        <li>Заголовки безопасности: Content-Security-Policy, X-Frame-Options: DENY, HSTS.</li>
        <li>Регулярное автоматизированное сканирование зависимостей и тесты изоляции тенантов.</li>
      </ul>
    </section>
  `;
}

/** All public HTML pages. */
export const PUBLIC_PAGE_PATHS = ["/", "/setup", "/ru/setup", "/about", "/privacy", "/terms", "/security"];

/** Indexable pages listed in the sitemap; utility/legal pages (/privacy, /terms) carry noindex to prevent brand cannibalization. */
export const SITEMAP_PAGE_PATHS = ["/", "/setup", "/ru/setup", "/about", "/security"];

/** `siteUrl` is empty when no public origin is configured: no Sitemap line then. */
export function renderRobotsTxt(siteUrl: string): string {
  return [
    "User-agent: *",
    "Disallow: /auth/",
    "Disallow: /oauth/",
    "Disallow: /account",
    "Allow: /",
    ...(siteUrl ? ["", `Sitemap: ${siteUrl}/sitemap.xml`] : []),
    "",
  ].join("\n");
}

export function renderSitemapXml(siteUrl: string): string {
  const urls = SITEMAP_PAGE_PATHS.map((p) => `  <url>\n    <loc>${escapeHtml(siteUrl + p)}</loc>\n  </url>`).join("\n");
  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls}
</urlset>
`;
}

export function renderNotFoundPage(): string {
  return `
    <h1 data-i18n="notfound_title">Страница не найдена</h1>
    <p class="mx-hero-lead" data-i18n="notfound_desc">Такой страницы нет. Возможно, ссылка устарела или в адресе опечатка.</p>
    <div class="mx-hero-actions">
      <a href="/" class="mx-button" data-i18n="nav_home">На главную</a>
      <a href="/setup" class="mx-button mx-button--quiet" data-i18n="nav_setup">Подключение</a>
    </div>
  `;
}

/**
 * The connection guide. Only clients the repository has evidence for are
 * listed as tested (OAuth redirect allowlist and client-metadata fast paths in
 * src/auth/oauth-controller.ts); every other client is described generically.
 */
export function renderSetupPage(siteUrl: string, russian = false): string {
  const mcpUrl = escapeHtml(`${siteUrl}/mcp`);
  return `
    ${russian ? `
    <a href="/setup" hreflang="en" lang="en">English guide</a>
    <h1>Как подключить Алису и Яндекс Станцию к ChatGPT или Claude</h1>
    <p>Без перепрошивки. Вы управляете Станцией из чата через MCP. На самой колонке по-прежнему отвечает Алиса.</p>
` : `
    <h1 data-i18n="setup_page_h1">Как подключить Алису и Яндекс Станцию к ChatGPT или Claude</h1>
    <p><a href="/ru/setup" hreflang="ru">Setup guide in Russian</a></p>
    <p class="mx-hero-lead" data-i18n="setup_page_lead">mctl-alice — независимый MCP-сервер: он подключает Яндекс Станцию и устройства из «Дома с Алисой» к ChatGPT или Claude. Добавьте адрес сервера, войдите через Яндекс ID и выберите разрешения. После подключения ассистент сможет показывать устройства и выполнять разрешённые действия.</p>`}
    <div id="guide-attribution" data-consent-version="2" hidden>
      <label><input type="checkbox" autocomplete="off"> ${russian
        ? "Разрешаю считать просмотры, копирования кнопкой, ручные команды копирования и начало входа, а при регистрации сохранить язык и источник для учёта первого вызова MCP. Cookie с ключом для отзыва на сервере действует до 30 минут. Случайная метка согласия хранится только в браузере до отзыва или очистки данных сайта."
        : "Help improve this guide. Count views, button copies, manual copy commands and sign-in starts. Save the guide language and referral category at signup to count first MCP use. Optional 30-minute cookie with a server revocation key. A random consent marker stays in this browser until withdrawal or site data removal."}</label>
      <span id="guide-withdraw-reminder">${russian
        ? "Снятие галочки останавливает сбор в браузере. Если удаление источника не подтверждено, войдите в тот же аккаунт и повторите отзыв. Для каждого аккаунта это нужно сделать отдельно."
        : "Unchecking stops browser collection. If removal was not confirmed, sign in to the same account and retry withdrawal. Repeat for each account separately."}</span>
      <span id="guide-account-state" role="status">${russian
        ? "Статус аккаунта не проверен."
        : "Account status unavailable."}</span>
      <button type="button" id="guide-status-refresh">${russian ? "Проверить статус аккаунта" : "Check account status"}</button>
      <span id="guide-withdraw-warning" role="alert" hidden>${russian
        ? "Отзыв не подтверждён. Проверьте соединение и повторите попытку. Если браузер блокирует удаление cookie, очистите данные сайта."
        : "Withdrawal unconfirmed. Check your connection and retry. If your browser blocks cookie removal, clear site data."}
      </span>
      <button type="button" id="guide-withdraw-retry">${russian ? "Отозвать согласие" : "Withdraw consent"}</button>
      <button type="button" id="guide-withdraw-current" hidden>${russian ? "Отозвать для текущего аккаунта" : "Withdraw for the current account"}</button>
      <span id="guide-withdraw-status" role="status" hidden></span>
      <a href="/privacy">${russian ? "Конфиденциальность" : "Privacy"}</a>
    </div>
    <div class="mx-endpoint setup-endpoint">
      <code id="mcp-url">${mcpUrl}</code>
      <button class="mx-button" id="copy-url" type="button" aria-label="${russian ? "Скопировать адрес MCP" : "Copy MCP URL"}">${russian ? "Скопировать" : "Copy"}</button>
    </div>
    <div id="copy-help" role="status" hidden>${russian ? "Выделите адрес выше и скопируйте его вручную." : "Select the address above and copy it manually."}</div>

    ${russian ? `
    <nav class="guide-jumps" aria-label="Выберите ассистента">
      <a class="mx-button" href="#setup-chatgpt">ChatGPT</a>
      <a class="mx-button mx-button--quiet" href="#setup-claude">Claude</a>
      <a href="#setup-codex">Codex</a>
    </nav>
    <p>Скопируйте адрес выше и откройте сервис в том же браузере. Если добавить сервер с телефона не получается, попробуйте веб-версию на компьютере.</p>
    <section aria-labelledby="setup-chatgpt">
      <h2 id="setup-chatgpt">Подключение в ChatGPT</h2>
      <ol>
        <li>Откройте <a href="https://chatgpt.com/plugins" rel="noreferrer">Plugins в ChatGPT</a>. Нажмите «+» и выберите <strong>Add custom MCP server</strong>. Эта функция доступна не во всех тарифах и рабочих пространствах.</li>
        <li>Введите имя Alice, вставьте адрес в Connection и выберите OAuth. Прочитайте предупреждение и, если согласны, нажмите <strong>Create as a plugin</strong>.</li>
        <li>Проверьте список инструментов. При запросе входа <a href="#setup-check">подключите Яндекс ID</a>.</li>
      </ol>
    </section>
    <section aria-labelledby="setup-claude">
      <h2 id="setup-claude">Подключение в Claude</h2>
      <ol>
        <li>Откройте <a href="https://claude.ai/" rel="noreferrer">Claude</a> и выберите <strong>Customize → Connectors → «+» → Add custom connector</strong>.</li>
        <li>Введите имя Alice и адрес MCP. Нажмите <strong>Add</strong>, затем <strong>Connect</strong>. Если добавление ограничено, обратитесь к администратору пространства.</li>
        <li>Войдите через Яндекс ID и включите Alice в чате через «+». <a href="#setup-check">Проверьте подключение</a>.</li>
      </ol>
    </section>
    <section aria-labelledby="setup-check">
      <h2 id="setup-check">Яндекс ID и первая проверка</h2>
      <p>Войдите с аккаунтом из «Дома с Алисой». Для начала оставьте только просмотр устройств (<code>iot:view</code>). Вернитесь в чат и выберите Alice.</p>
      <blockquote>Покажи мои колонки и комнаты. Ничего не меняй.</blockquote>
      <p>Проверьте, что ассистент вызвал <code>alice_list_devices</code> и назвал ваши устройства. Если список пуст, сверьте аккаунт и разрешения. Если вход не открылся, проверьте, что разрешены окна авторизации.</p>
    </section>
    <section aria-labelledby="setup-demo">
      <h2 id="setup-demo">Пример в ChatGPT · громкость Станции</h2>
      <p>Если вы разрешили только просмотр, переподключите Alice в ChatGPT. На странице согласия проверьте аккаунт Яндекса, оставьте просмотр и добавьте управление устройствами (<code>iot:control</code>). Если такого разрешения нет, проверьте, запрашивает ли его клиент.</p>
      <p>Для управления громкостью подключите Quasar в <a href="/account">личном кабинете</a>. Quasar использует неофициальный доступ через веб-сессию Яндекса. Для просмотра устройств он не нужен.</p>
      <blockquote>Поставь громкость 2 на кухонной Станции. Остальные колонки не трогай.</blockquote>
      <p>Замените кухню на свою комнату. Если колонок несколько, уточните название. Перед подтверждением проверьте, что ChatGPT выбрал <code>alice_set_volume</code> для нужной колонки с уровнем <code>2</code>. После выполнения сверьте громкость в «Доме с Алисой».</p>
    </section>
    <section aria-labelledby="setup-codex">
      <h2 id="setup-codex">Подключение в Codex</h2>
      <p>Выполните первую команду. Если вход не открылся, выполните вторую.</p>
      <p><strong>Codex CLI:</strong></p>
      <pre><code>codex mcp add alice --url <span class="mcp-url-slot">${mcpUrl}</span></code></pre>
      <pre><code>codex mcp login alice</code></pre>
    </section>` : `
    <section aria-labelledby="setup-prerequisites">
      <h2 id="setup-prerequisites" data-i18n="setup_prerequisites_title">Что понадобится</h2>
      <p data-i18n="setup_prerequisites_desc">Нужны Яндекс Станция или устройства, уже добавленные в «Дом с Алисой», и доступ к тому же аккаунту Яндекса. Используйте ChatGPT, Claude или Codex с возможностью добавления удалённого MCP-сервера. Для просмотра устройств достаточно разрешения iot:view. Quasar не нужен для этой первой проверки.</p>
    </section>

    <section aria-labelledby="setup-tested">
      <h2 id="setup-tested" data-i18n="setup_tested_title">Проверенные клиенты</h2>
      <ul data-i18n-html="setup_tested_list"><li><strong>ChatGPT</strong>: откройте <em>Plugins</em> (chatgpt.com/plugins), нажмите <em>«+»</em>, выберите добавление custom MCP-сервера и вставьте MCP URL. ChatGPT сам откроет вход через Яндекс ID.</li><li><strong>Claude</strong> (claude.ai и Claude Desktop): <em>Customize → Connectors → «+» → Add custom connector</em>, вставьте MCP URL и нажмите <em>Add</em>, затем <em>Connect</em>.</li><li><strong>Codex</strong>: выполните в терминале первую команду ниже, и Codex сам откроет вход через Яндекс ID. Если окно входа не открылось, выполните вторую. Расширение Codex для IDE и приложение ChatGPT для компьютера берут ту же настройку.</li></ul>
      <p><strong>Codex CLI:</strong></p>
      <pre><code>codex mcp add alice --url <span class="mcp-url-slot">${mcpUrl}</span></code></pre>
      <pre><code>codex mcp login alice</code></pre>
    </section>

    <section aria-labelledby="setup-voice-faq">
      <h2 id="setup-voice-faq" data-i18n="setup_voice_faq_title">Частый вопрос: заменяет ли это Алису на ChatGPT?</h2>
      <p data-i18n="setup_voice_faq_desc">Нет, сервис не меняет прошивку колонки. Яндекс Станция продолжает штатно работать с Алисой. При этом ваш внешний ИИ-ассистент (ChatGPT, Claude) получает возможность видеть устройства умного дома и управлять ими, а при подключённом Quasar — передавать на колонку фразы для озвучивания (TTS) и текстовые команды.</p>
    </section>

    <section aria-labelledby="setup-chatgpt-faq">
      <h2 id="setup-chatgpt-faq" data-i18n="setup_chatgpt_faq_title">Подключение ChatGPT к Яндекс Станции и колонкам с Алисой</h2>
      <p data-i18n-html="setup_chatgpt_faq_desc">Чтобы ChatGPT мог управлять устройствами и воспроизводить речь на колонках Яндекс Станция, добавьте сервер <code class="mcp-url-slot">${mcpUrl}</code> в ChatGPT. Для просмотра и управления умным домом достаточно войти через Яндекс ID. Если требуется озвучивать ответы через колонку (TTS) или отдавать ей голосовые команды, подключите Quasar в <a href="/account">личном кабинете</a>.</p>
    </section>

    <section aria-labelledby="setup-walkthrough">
      <h2 id="setup-walkthrough" data-i18n="setup_walk_title">Как это проходит</h2>
      <ol class="mx-steps" data-i18n-html="setup_walk_list">
        <li>Вы добавляете MCP URL, и ассистент открывает окно входа.</li>
        <li>Вы входите через Яндекс ID и разрешаете mctl-alice доступ к Умному дому.</li>
        <li>На странице согласия вы видите, какой ассистент просит доступ, и можете снять лишние разрешения: <code>iot:view</code> (смотреть устройства), <code>iot:control</code> (управлять ими), <code>quasar</code> (речь и текстовые команды на колонках).</li>
        <li>Вы возвращаетесь в ассистента и пишете, например: «Какие у меня колонки?» или «Выключи весь свет на кухне».</li>
        <li>По желанию подключаете Quasar в <a href="/account">личном кабинете</a>, чтобы колонки могли произносить фразы и выполнять текстовые команды. Без него остальные функции работают.</li>
      </ol>
    </section>

    <section aria-labelledby="setup-check">
      <h2 id="setup-check" data-i18n="setup_check_title">Первая проверка без управления устройствами</h2>
      <p data-i18n="setup_check_desc">После авторизации попросите ассистента: «Покажи мои устройства умного дома». Он должен вызвать alice_list_devices и показать устройства из вашего аккаунта Яндекса. Если список пуст, проверьте, что вошли в тот же аккаунт, где настроен «Дом с Алисой», и выдали iot:view. Для управления устройствами отдельно разрешите iot:control; речь и текстовые команды на колонках требуют необязательного подключения Quasar.</p>
    </section>

    `}
    <section aria-labelledby="setup-other">
      <h2 id="setup-other" data-i18n="setup_other_title">Конфигурации для других MCP-клиентов</h2>
      <p data-i18n="setup_other_desc">Другие клиенты, которые подключают удалённые MCP-серверы с авторизацией OAuth 2.1 (Claude Code, Cursor, Windsurf, Zed), должны подойти, но мы их не проверяли. Скопируйте нужный формат:</p>
      <p><strong>Claude Code CLI:</strong></p>
      <pre><code>claude mcp add --transport http alice <span class="mcp-url-slot">${mcpUrl}</span></code></pre>
      <p><strong>Cursor IDE (<code>.cursor/mcp.json</code>) & Windsurf (<code>mcp_config.json</code>):</strong></p>
      <pre><code>{
  "mcpServers": {
    "alice": { "url": "<span class="mcp-url-slot">${mcpUrl}</span>" }
  }
}</code></pre>
      <p><strong>Zed Editor (<code>settings.json</code>):</strong></p>
      <pre><code>{
  "context_servers": {
    "alice": { "url": "<span class="mcp-url-slot">${mcpUrl}</span>" }
  }
}</code></pre>
    </section>

    <section aria-labelledby="setup-data">
      <h2 id="setup-data" data-i18n="setup_data_title">Ваши данные и как отозвать доступ</h2>
      <ul data-i18n-html="setup_data_list">
        <li><strong>История устройств.</strong> Облачный сервис не собирает и не хранит историю состояний устройств, включать её не нужно. Инструмент <code>alice_get_device_history</code> здесь новых данных не возвращает.</li>
        <li><strong>Ваши данные.</strong> Что хранится и сколько, перечислено в <a href="/privacy">политике конфиденциальности</a>. Кнопки выгрузки нет. Чтобы получить копию сведений о вашем аккаунте, напишите на <a href="mailto:support@mctl.ai">support@mctl.ai</a>.</li>
        <li><strong>Отключить ассистента.</strong> В <a href="/account">личном кабинете</a> нажмите «Отозвать» рядом с ассистентом: его токены перестанут работать сразу.</li>
        <li><strong>Отключить Quasar.</strong> Кнопка в личном кабинете удаляет сохранённую веб-сессию и сценарии <code>mctl-*</code>, созданные сервисом.</li>
        <li><strong>Удалить всё.</strong> «Удалить все мои данные» в личном кабинете стирает аккаунт, токены, сессии и сценарии <code>mctl-*</code>.</li>
        <li><strong>На стороне Яндекса.</strong> Удаление в mctl-alice стирает наши копии ключей, но не отзывает их у Яндекса. Доступ приложения и веб-сессию, созданную входом по QR, можно отозвать в <a href="https://id.yandex.ru/security" target="_blank" rel="noopener">Яндекс ID</a>.</li>
      </ul>
    </section>

    <div class="mx-hero-actions">
      <a href="/account" class="mx-button" data-i18n="setup_btn_account">Личный кабинет</a>
      <a href="/" class="mx-button mx-button--quiet" data-i18n="nav_home">На главную</a>
    </div>
  `;
}
