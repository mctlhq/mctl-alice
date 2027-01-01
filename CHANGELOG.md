# Changelog

Versions follow semantic versioning; tags carry no `v` prefix. Full notes for
every version are on the [Releases page](https://github.com/mctlhq/mctl-alice/releases).

## [2.37.1](https://github.com/mctlhq/mctl-alice/compare/2.37.0...2.37.1) (2027-01-01)


### Bug Fixes

* **storage:** guard the clients a passed pool already has ([8a6a4df](https://github.com/mctlhq/mctl-alice/commit/8a6a4dfd5677e005c49f710f43c588377a80f94b))
* **storage:** listen on every client for the life of its connection ([5d54ff0](https://github.com/mctlhq/mctl-alice/commit/5d54ff0c2dcbfcdca88323207a1b275e95f66061))
* **storage:** refuse a pool that already has connections ([6e2cd4c](https://github.com/mctlhq/mctl-alice/commit/6e2cd4cb6945a06bed4da1853732a66a7dfa0795))
* **storage:** survive a Postgres restart without exiting ([a35a8c0](https://github.com/mctlhq/mctl-alice/commit/a35a8c0fa4fce42b341ede2e5f23fe883f4cb4d3))
* **storage:** survive a Postgres restart without exiting ([df4def3](https://github.com/mctlhq/mctl-alice/commit/df4def3ffff122ad2ca8dc8faf7934f98cafab21))

## [2.37.0](https://github.com/mctlhq/mctl-alice/compare/2.36.0...2.37.0) (2027-01-01)


### Features

* **metrics:** isolate opt-in guide analytics and withdrawal handling ([154d8c7](https://github.com/mctlhq/mctl-alice/commit/154d8c74fb661bd9be789d83bff028a621a60cc7))


### Bug Fixes

* **analytics:** attempt each withdrawal independently and handle unavailable writers ([e4f1d03](https://github.com/mctlhq/mctl-alice/commit/e4f1d03acb694758198cf24b749d2ac41cf3444a))
* **analytics:** avoid shared lookup lockouts and recover controls after storage outages ([bf59b6a](https://github.com/mctlhq/mctl-alice/commit/bf59b6a1197eed1da3340eee607c4b3b03be837e))
* **analytics:** batch cold withdrawal verification and preserve newer browser revisions ([30d1fa6](https://github.com/mctlhq/mctl-alice/commit/30d1fa68b89cb6c75b4edafbf9384fcdf4cbd53d))
* **analytics:** bind account withdrawal to the displayed session and verify acknowledgment scope ([db9296a](https://github.com/mctlhq/mctl-alice/commit/db9296aac4bdb08a907f0f30a671d21f405f2b85))
* **analytics:** bound delayed guide events with a server-issued time window ([cd8bb36](https://github.com/mctlhq/mctl-alice/commit/cd8bb36e55cf6af6ed632de27d9072cdeeac558c))
* **analytics:** confirm OAuth observations only after browser revalidation ([745a35e](https://github.com/mctlhq/mctl-alice/commit/745a35ef747dbb4992869951cdc6cc429399ee72))
* **analytics:** consume login forms once and invalidate pre-reservation grants ([e83a7b2](https://github.com/mctlhq/mctl-alice/commit/e83a7b206dfe70ae77a6c4c302f74f0210c7a3fd))
* **analytics:** drain login measurements and separate account checks from past withdrawals ([9914fc9](https://github.com/mctlhq/mctl-alice/commit/9914fc980cd92a1cff3129ff8a3a585cb1b3c78a))
* **analytics:** enforce withdrawal limits before storage and serialize cookie cleanup ([0ef2e5d](https://github.com/mctlhq/mctl-alice/commit/0ef2e5dddc465d06cf1f39ad5d12d4c4dff22e4a))
* **analytics:** expire delayed login confirmations before acknowledging withdrawal ([489ee16](https://github.com/mctlhq/mctl-alice/commit/489ee16b89c3048055d83dd224e2de93462c43ec))
* **analytics:** honor captured withdrawal targets and refresh cold admission snapshots ([18305e8](https://github.com/mctlhq/mctl-alice/commit/18305e89996bb0ac4149de9b0ec8c5f3c1b77bc4))
* **analytics:** isolate signup from counter storage and skip empty withdrawal work ([98577b2](https://github.com/mctlhq/mctl-alice/commit/98577b27c14a96facfd5a584939c23a410f47bfa))
* **analytics:** isolate throttled targets and capture grants before advancing consent ([bcbb04f](https://github.com/mctlhq/mctl-alice/commit/bcbb04f0c851d44e81f44f1cd01c646cda5e6a15))
* **analytics:** pace unverified lookups and synchronize replacement grants ([7d26ab1](https://github.com/mctlhq/mctl-alice/commit/7d26ab1b52b99cee3038dc187ede08ef40deeefe))
* **analytics:** pin retry targets and separate signed-out status traffic ([ee6ec0a](https://github.com/mctlhq/mctl-alice/commit/ee6ec0ad7d5537897abe748f11112e87cda7e777))
* **analytics:** preserve retry ownership across tabs and prove throttled withdrawal ([562dd69](https://github.com/mctlhq/mctl-alice/commit/562dd69c48df3d5b2560d58cdbc37f315001f87c))
* **analytics:** preserve unreadable grants and defer validation to retryable events ([806782e](https://github.com/mctlhq/mctl-alice/commit/806782e179d16c274c7f2beec089f2130fcbd26c))
* **analytics:** prevent ambient cookie fallback and bound capacity warmup retries ([ec76737](https://github.com/mctlhq/mctl-alice/commit/ec76737bb5c1d09b4eb4b73dd394ca4df2d145d7))
* **analytics:** protect live status and withdrawal capacity across replicas ([9c5f347](https://github.com/mctlhq/mctl-alice/commit/9c5f3470cb1492498760d64bc3b2b84662962155))
* **analytics:** release completed lookup slots and superseded withdrawal state ([f32d20f](https://github.com/mctlhq/mctl-alice/commit/f32d20febd3203aedbd4d19f8c115bfc0267b9c8))
* **analytics:** report ambiguous form consumption and missing storage support ([f6646fb](https://github.com/mctlhq/mctl-alice/commit/f6646fb03810886f52c8523cfaea97a294170c6b))
* **analytics:** require live script consent for login and retain offline withdrawal guidance ([0bf245e](https://github.com/mctlhq/mctl-alice/commit/0bf245e4d39377969f7951a5f9293fbaa1cabaf8))
* **analytics:** require single-use server receipts for guide counters ([b8d76f2](https://github.com/mctlhq/mctl-alice/commit/b8d76f297a171722c1d94d51080fcbda76be060d))
* **analytics:** reserve withdrawal capacity by verified target and preserve proof lifetime ([82b87a9](https://github.com/mctlhq/mctl-alice/commit/82b87a96169bb37c3111539be24e836d20ac42d6))
* **analytics:** retain manual revocation retries and distinguish busy grant lookups ([10629f1](https://github.com/mctlhq/mctl-alice/commit/10629f1fb73c8496f4c5f41c2e4362bc5f3d4092))
* **analytics:** retain session binding across blur and isolate guide status capacity ([efbd190](https://github.com/mctlhq/mctl-alice/commit/efbd190dc8673bf78c4873b9c2850e786af07111))
* **analytics:** retry transient form contention and protect withdrawal capacity ([57a3e80](https://github.com/mctlhq/mctl-alice/commit/57a3e80380fe253d27b16b384d33c68e91398d85))
* **analytics:** revoke temporary server grants and reject stale consent cookies ([11788c9](https://github.com/mctlhq/mctl-alice/commit/11788c9c1e747488f2ad4ece1a372707b707f19a))
* **analytics:** separate status reads from explicit retry targeting and preserve withdrawal access ([239d1f0](https://github.com/mctlhq/mctl-alice/commit/239d1f07793ccddf7379ead06a1f78a2509f7d57))
* **analytics:** share overflow verification and cancel old publishers before version changes ([ae878d3](https://github.com/mctlhq/mctl-alice/commit/ae878d3595bb112d80cbac64f38eb5793bbc8904))
* **analytics:** surface form storage outages and reject event bodies before lookup ([31abe26](https://github.com/mctlhq/mctl-alice/commit/31abe26bee35fe7dbe79ea7c7ff6ef658768710b))
* **analytics:** validate status before admission and isolate stale session reads ([548fefb](https://github.com/mctlhq/mctl-alice/commit/548fefb592872e1158c3a2032fb8b4dee00f5599))
* **analytics:** verify each revocation budget and serialize retry cookie writes ([73488ff](https://github.com/mctlhq/mctl-alice/commit/73488ff449cd63e7618bc63afa897a73e7fdb6a0))
* **auth:** disable duplicate fallback navigation and read guide status atomically ([af4b693](https://github.com/mctlhq/mctl-alice/commit/af4b693026bcf18e60ecf6253e1ae7ce9dd82662))
* **auth:** preserve login budget during guide checks and skip saturated pools ([f182742](https://github.com/mctlhq/mctl-alice/commit/f1827421b95ebaa691358d7af1ae386c75309204))
* **auth:** submit guided login once without a competing timeout redirect ([0e1c043](https://github.com/mctlhq/mctl-alice/commit/0e1c043d5fb3d09cb81e69f945de2108d7516d9c))
* **metrics:** bound PostgreSQL account and session operations on guide routes ([8a3cd02](https://github.com/mctlhq/mctl-alice/commit/8a3cd025a5fd8a7314816ec6f59bd90adde88f0d))
* **metrics:** confirm account withdrawal only for an updated session owner ([8b1f81c](https://github.com/mctlhq/mctl-alice/commit/8b1f81c25278c47a1ee82f4368483e960e559ec0))
* **metrics:** limit guide traffic independently and bound registration queries ([81fbf57](https://github.com/mctlhq/mctl-alice/commit/81fbf57711c2e39328927bebfba8247910d64219))
* **metrics:** separate account withdrawal status from browser consent and bound database work ([f9100fc](https://github.com/mctlhq/mctl-alice/commit/f9100fc6c95bbca4874fd0539563bb9e565103d0))
* **web:** cancel in-flight publishers before clearing the guide cookie ([340bdc6](https://github.com/mctlhq/mctl-alice/commit/340bdc6888ab4e56e17012768ff28c9c6bc16d21))
* **web:** cancel pending grants synchronously and defer the login fallback link ([1608ef7](https://github.com/mctlhq/mctl-alice/commit/1608ef75704117383359463605da49fe4c70e540))
* **web:** close admission before draining consent readers with read-only cookies ([fa8aa2c](https://github.com/mctlhq/mctl-alice/commit/fa8aa2c215961f69327272d553a61cf7fa13a16a))
* **web:** isolate guide admission and honor fresh grants across replicas ([175c31d](https://github.com/mctlhq/mctl-alice/commit/175c31d02a3277bfee72dde0e77b437c3a25d9cb))
* **web:** never expire an uncaptured consent cookie ([a54b232](https://github.com/mctlhq/mctl-alice/commit/a54b232f1096205e87c0dc4038aac3643ef38af0))
* **web:** preserve withdrawal on storage failure and across SQLite upgrades ([b9cf78f](https://github.com/mctlhq/mctl-alice/commit/b9cf78f994629eb5510e8c6750cc13676194a626))
* **web:** require a verified withdrawal marker before showing confirmation ([3a32aa5](https://github.com/mctlhq/mctl-alice/commit/3a32aa5c9ac299757a3b7206f07172075ff3bdfd))
* **web:** require confirmed form consumption for signup attribution and cap aggregate traffic ([d7db119](https://github.com/mctlhq/mctl-alice/commit/d7db119c095022d204bbff965ede60025ef6c2cb))
* **web:** require issued grants for login forms and drop replayed claims ([c6fa4b9](https://github.com/mctlhq/mctl-alice/commit/c6fa4b9546db829204ad8bc76d7a18cee058d9d0))
* **web:** serialize grant removal with event dispatch and handle duplicate session hashes ([6d5d914](https://github.com/mctlhq/mctl-alice/commit/6d5d9141dbceb7608f1b01559025692fbf853783))
* **web:** serialize withdrawal revisions and disable fallback before waiting for consent ([a362966](https://github.com/mctlhq/mctl-alice/commit/a362966b73ccb38706a9a2379adb3c79a72e75f7))
* **web:** validate withdrawal before clearing alerts and expire account snapshots ([48cf4c9](https://github.com/mctlhq/mctl-alice/commit/48cf4c91cc9ccfd1e7b02559e1a0d24db811c17b))
* **web:** verify grant removal and clear obsolete cross-tab confirmations ([a56f200](https://github.com/mctlhq/mctl-alice/commit/a56f200eaf30f79096ecda8e025a637a2c669321))

## [2.36.0](https://github.com/mctlhq/mctl-alice/compare/2.35.0...2.36.0) (2026-12-31)


### Features

* **web:** simplify Russian setup and mobile MCP URL copying ([5d070ed](https://github.com/mctlhq/mctl-alice/commit/5d070ed26e7bcc5ac711ea30e6c27cfaf5ede0d6))
* **web:** simplify the Russian setup guide and mobile MCP URL copying ([3fa8c2f](https://github.com/mctlhq/mctl-alice/commit/3fa8c2fddbca93c0b55d6b8f9f0a92014dabec22))


### Bug Fixes

* **web:** clear stale copy feedback and test Russian guide links ([21ac585](https://github.com/mctlhq/mctl-alice/commit/21ac5852606e4e07c9830bcef212bf1c78e78f7b))

## [2.35.0](https://github.com/mctlhq/mctl-alice/compare/2.34.0...2.35.0) (2026-12-24)


### Features

* **web:** use the shared Apps menu and ink icons from kit 0.29.0 ([5415478](https://github.com/mctlhq/mctl-alice/commit/54154786b59bb9e2cf53f9b025ed01762edfd7c9))
* **web:** use the shared Apps menu and ink icons from kit 0.29.0 ([7a02291](https://github.com/mctlhq/mctl-alice/commit/7a02291dbca31ff3e4748b996ea5b7ae76ed3181))


### Bug Fixes

* **ui:** take the final Apps menu from kit 0.29.0 ([9dabb6c](https://github.com/mctlhq/mctl-alice/commit/9dabb6c372ae0bde4b8473505d8e11519b262557))

## [2.34.0](https://github.com/mctlhq/mctl-alice/compare/2.33.0...2.34.0) (2026-12-23)


### Features

* **web:** move to the 0.28.0 styles with a neutral accent ([21292ba](https://github.com/mctlhq/mctl-alice/commit/21292ba3f8d5fc3971c56bdd5f956e70512e3e4b))
* **web:** move to the 0.28.0 styles with a neutral accent ([f060509](https://github.com/mctlhq/mctl-alice/commit/f060509b64f1405601075cfcbf48dc0ee7bb019d))


### Bug Fixes

* **web:** check the token stylesheets against pinned checksums ([bf961c8](https://github.com/mctlhq/mctl-alice/commit/bf961c8f4eefc647b54642adbc5a004d301b0928))
* **web:** refuse an empty or wrong token stylesheet ([623d12d](https://github.com/mctlhq/mctl-alice/commit/623d12d5b9e58ac5e767272e6b21e58913b825be))

## [2.33.0](https://github.com/mctlhq/mctl-alice/compare/2.32.0...2.33.0) (2026-12-23)


### Features

* **stats:** measure first MCP use by opt-in setup source ([9d99aed](https://github.com/mctlhq/mctl-alice/commit/9d99aed1fda4c07a4c44c106107d53b3901efe2d))
* **web:** add Russian setup guide and opt-in attribution ([936ad1d](https://github.com/mctlhq/mctl-alice/commit/936ad1da253fe30a263b4f48206b7070d9ce542c))
* **web:** publish a separate Russian setup guide ([067766f](https://github.com/mctlhq/mctl-alice/commit/067766fc391831b1496388ea2b4eb52ce8adae72))


### Bug Fixes

* **web:** verify guide consent after cookie changes ([9bd6ee9](https://github.com/mctlhq/mctl-alice/commit/9bd6ee91d48396149fbf1afa3cce77584cd0d179))

## [2.32.0](https://github.com/mctlhq/mctl-alice/compare/2.31.0...2.32.0) (2026-12-22)


### Features

* **web:** serve /llms.txt and Markdown copies of the pages for AI agents ([eb72b39](https://github.com/mctlhq/mctl-alice/commit/eb72b39c7f5250d2f162ed3bc7857a330d90b783))
* **web:** serve /llms.txt and Markdown copies of the pages for AI agents ([1491f65](https://github.com/mctlhq/mctl-alice/commit/1491f65cc392c01edf3345cdcdc4800cc8b82827))


### Bug Fixes

* **web:** a parse error is a broken page; CSS hiding; headerless tables ([5accf87](https://github.com/mctlhq/mctl-alice/commit/5accf87f46b934339e107ae52b3392053dde8fc2))
* **web:** negotiate JSON on / with HTML and Markdown; harden the copy checks ([7f2d0a1](https://github.com/mctlhq/mctl-alice/commit/7f2d0a174e68791277005395bb1ff5279a669190))
* **web:** negotiate Markdown with negotiator (RFC 9110), not hand rules ([5541613](https://github.com/mctlhq/mctl-alice/commit/5541613547fb0b51eab663aa0ac1c452240d0fff))
* **web:** no guessed origins, strict charset, Vary on every / answer ([add38f2](https://github.com/mctlhq/mctl-alice/commit/add38f2f98dfd4746497c313814c7c48d46f7522))
* **web:** offer the exact served types; refuse renders with an open script ([398d29c](https://github.com/mctlhq/mctl-alice/commit/398d29c5e167eb800b41d7116962927c48f9c272))
* **web:** pick the most specific Markdown range; refuse cut-off renders ([86f8deb](https://github.com/mctlhq/mctl-alice/commit/86f8debe98b45ca949503ab7756bca99a5609ed1))
* **web:** tell an unreadable home page from a missing one; read quoted Accept params ([94463f8](https://github.com/mctlhq/mctl-alice/commit/94463f8c6392be3f05f02e4bfb5040a4b9be45b1))

## [2.31.0](https://github.com/mctlhq/mctl-alice/compare/2.30.0...2.31.0) (2026-12-21)


### Features

* **web:** use the shared document template on the public pages ([5904235](https://github.com/mctlhq/mctl-alice/commit/5904235d16045cc1c012e8c1b2acca7e4fec9f3d))
* **web:** use the shared document template on the public pages ([ac91c75](https://github.com/mctlhq/mctl-alice/commit/ac91c75e1e9f6d2b119a5ca117ca3593e2091134))


### Bug Fixes

* **web:** keep the prompt list and manual cookie steps styled ([e90a8f0](https://github.com/mctlhq/mctl-alice/commit/e90a8f0614f01777a895787ad4bec3b4f0560fd5))

## [2.30.0](https://github.com/mctlhq/mctl-alice/compare/2.29.0...2.30.0) (2026-12-19)


### Features

* **web:** use the shared first block and page parts ([112b409](https://github.com/mctlhq/mctl-alice/commit/112b409dbde1e4c0bd6ccbc52554ee51173c0448))
* **web:** use the shared first block and page parts ([91e1804](https://github.com/mctlhq/mctl-alice/commit/91e1804edf0366c5d0d6af828de010fc24d7e543))

## [2.29.0](https://github.com/mctlhq/mctl-alice/compare/2.28.1...2.29.0) (2026-12-19)


### Features

* **web:** make the site English only on the shared layout ([136193b](https://github.com/mctlhq/mctl-alice/commit/136193bf90387ca5116ae13e339d349bf0a458d6))
* **web:** make the site English only on the shared layout ([bbf30a7](https://github.com/mctlhq/mctl-alice/commit/bbf30a709431f3a1cff5588c61a43b3942dc4611))


### Bug Fixes

* **web:** drop the last call to the removed language helper ([47bca8f](https://github.com/mctlhq/mctl-alice/commit/47bca8f861a90339a1799c2aa9276901c48bdbcb))

## [2.28.1](https://github.com/mctlhq/mctl-alice/compare/2.28.0...2.28.1) (2026-12-18)


### Bug Fixes

* **web:** drop the Approach link from the MCTL menu ([3406f63](https://github.com/mctlhq/mctl-alice/commit/3406f636c36185ebbfdeb120c2fa843b66b883a8))
* **web:** drop the Approach link from the MCTL menu ([4060497](https://github.com/mctlhq/mctl-alice/commit/406049735117d233eeca97fdf1f94c64f87dee80))

## [2.28.0](https://github.com/mctlhq/mctl-alice/compare/2.27.1...2.28.0) (2026-12-16)


### Features

* **web:** move Alice links out of the Apps menu into a second header ([f87609a](https://github.com/mctlhq/mctl-alice/commit/f87609ac683a92b25799d3ec9f685d8820ba475b))
* **web:** move Alice links out of the Apps menu into a second header ([0a2fa27](https://github.com/mctlhq/mctl-alice/commit/0a2fa27cb97b7f8705a8527f304981f60b0a2636))


### Bug Fixes

* **web:** keep the Alice bar's tab order matching what is seen ([ab1eca3](https://github.com/mctlhq/mctl-alice/commit/ab1eca3389779ec7e6a9bc3a65644430ac50c49e))

## [2.27.1](https://github.com/mctlhq/mctl-alice/compare/2.27.0...2.27.1) (2026-12-15)


### Bug Fixes

* the Job Feed host is jf.mctl.ai, not jb.mctl.ai ([13777fb](https://github.com/mctlhq/mctl-alice/commit/13777fb0250b3f644c15dd806ee684df760690f3))

## [2.27.0](https://github.com/mctlhq/mctl-alice/compare/2.26.0...2.27.0) (2026-12-14)


### Features

* **ui:** follow the system theme, shared accent and mobile footer ([929ae5d](https://github.com/mctlhq/mctl-alice/commit/929ae5d8259b411f3e8357a9cda372b895459042))
* **ui:** follow the system theme, shared accent and mobile footer ([359d5d0](https://github.com/mctlhq/mctl-alice/commit/359d5d0198f35381ed4204e3b1fd82f0af28a81b))

## [2.26.0](https://github.com/mctlhq/mctl-alice/compare/2.25.0...2.26.0) (2026-12-14)


### Features

* pin Alice styles to ui.mctl.ai 0.23.0 ([9d583e1](https://github.com/mctlhq/mctl-alice/commit/9d583e1ea5cc063370cce79e31300a5b2cf2d44b))
* pin Alice styles to ui.mctl.ai 0.23.0 ([450f279](https://github.com/mctlhq/mctl-alice/commit/450f279a008c6c098853d973f0f36309c103e79b))
* use one bar and the hub footer on Alice ([0ca1970](https://github.com/mctlhq/mctl-alice/commit/0ca19706ba06c79628520a399e3904b1ad05b3a1))
* use one bar and the hub footer on Alice ([e7ca53e](https://github.com/mctlhq/mctl-alice/commit/e7ca53e3f59c645798a321feedb6d8d22ec75c3c))


### Bug Fixes

* keep Alice page links under the title ([9e247d6](https://github.com/mctlhq/mctl-alice/commit/9e247d6ffbdfde414e7d0d5d3e86f5d27dfeb433))
* link Alice legal pages from inner chrome ([85da561](https://github.com/mctlhq/mctl-alice/commit/85da561f08ac3631f0e7ace30f4d29f85ee19ead))

## [2.25.0](https://github.com/mctlhq/mctl-alice/compare/2.24.0...2.25.0) (2026-12-13)


### Features

* align Alice navigation and keep EN and RU actions stable ([0de2fc0](https://github.com/mctlhq/mctl-alice/commit/0de2fc06d1f8e33e7be204ccadc1b3daf0213440))


### Bug Fixes

* retain focus for nested mobile links in both browser event orders ([7db6d66](https://github.com/mctlhq/mctl-alice/commit/7db6d662166bb4f1dfcd3f886cc87a811b68a400))
* retain keyboard focus when the closed directory switches layout ([79c447a](https://github.com/mctlhq/mctl-alice/commit/79c447ad63014bab9e81da484d7dea610c31566e))
* sync directory positioning and restore focus across layout changes ([081f65b](https://github.com/mctlhq/mctl-alice/commit/081f65bd6a3de5a1e189ce89b7f4b13a150405b4))

## [2.24.0](https://github.com/mctlhq/mctl-alice/compare/2.23.0...2.24.0) (2026-12-13)


### Features

* **dialogs:** serve Yandex Dialogs skills with live service status ([7ae5af6](https://github.com/mctlhq/mctl-alice/commit/7ae5af62eccc6ac241f7b3dce2d50e1a9d4e200e))
* **dialogs:** serve Yandex Dialogs skills with live service status ([3091f8f](https://github.com/mctlhq/mctl-alice/commit/3091f8fa83f10d8ba66e42d489b0ec6b5cd6c1da))


### Bug Fixes

* **dialogs:** a CRLF cut between stream chunks is one line end ([75dc143](https://github.com/mctlhq/mctl-alice/commit/75dc1434d9d589bad1b17b6b1a99c1ee9e5b6480))
* **dialogs:** a trailing CR ends its SSE line; MCP error bodies dropped ([9274dfe](https://github.com/mctlhq/mctl-alice/commit/9274dfe24d1efa17e728fe24384483cef3071168))
* **dialogs:** address review findings on the Dialogs endpoint ([f36ecea](https://github.com/mctlhq/mctl-alice/commit/f36ecea3248789122529395378c9e98b4892332c))
* **dialogs:** bound the handshake on its own, read every spoken mctl name ([66b7b1b](https://github.com/mctlhq/mctl-alice/commit/66b7b1b380626081425ae86bf942e10640daaad3))
* **dialogs:** bound the whole handshake, configured names before spoken ones ([c9f9d66](https://github.com/mctlhq/mctl-alice/commit/c9f9d667487cdaea8450c2677b1a17f98a05ea3d))
* **dialogs:** check the answer's team, keep the client on tool errors ([7e61fcc](https://github.com/mctlhq/mctl-alice/commit/7e61fcc4e9a9f1168261f99ac42fbd12479b089a))
* **dialogs:** close() aborts a pending handshake; phrase fields required ([f04988e](https://github.com/mctlhq/mctl-alice/commit/f04988e6faca6c8a3637237a8ce557af010d25e4))
* **dialogs:** DNS-label service names, JSON BOMs passed on, no URL credentials ([c474268](https://github.com/mctlhq/mctl-alice/commit/c474268955efdec7093836de4a041892c76d0fbc))
* **dialogs:** drop a stuck handshake, unknown version, unified name matching ([1fbed0b](https://github.com/mctlhq/mctl-alice/commit/1fbed0b118e6a197bc72c2ef01bef5a519c33eed))
* **dialogs:** fail fast on bad config and harden status parsing ([04b3f71](https://github.com/mctlhq/mctl-alice/commit/04b3f7132d1ba3162b65c8a51365b688f113843e))
* **dialogs:** https-only status URL, strict UTF-8, guard only 2xx answers ([d9f7b43](https://github.com/mctlhq/mctl-alice/commit/d9f7b43ff741e4c0a03c9f2435d25f12a90cbd90))
* **dialogs:** keep the client on HTTP error answers, unique secrets, full service names ([2d4e7fc](https://github.com/mctlhq/mctl-alice/commit/2d4e7fc28b0344d8d4ccfe5719865913d7ff295a))
* **dialogs:** keep the client on JSON-RPC errors, validate ids and aliases ([397f3f9](https://github.com/mctlhq/mctl-alice/commit/397f3f91db963a1a4bec64b61f44aa2083ebf22f))
* **dialogs:** linear, size-capped strictJsonFetch; BOM read as the SDK does ([b30d5e1](https://github.com/mctlhq/mctl-alice/commit/b30d5e1123889040601bd29bba50d1cf61db62b2))
* **dialogs:** log the outcome the caller heard; known states; close owned source ([0622fed](https://github.com/mctlhq/mctl-alice/commit/0622fed897c70a5108c6517172dc95fbd9fa3448))
* **dialogs:** log unavailable lookups; equal matches go to the one said first ([4a9dcfe](https://github.com/mctlhq/mctl-alice/commit/4a9dcfe8a3c3691dacaf8ee87c0007a9acc2954b))
* **dialogs:** malformed webhook requests; only 200/202 MCP answers ([8e3c480](https://github.com/mctlhq/mctl-alice/commit/8e3c480b837d223718c300cb413a44ebb3bdf8ff))
* **dialogs:** never reset the client on an MCP error answer; longest alias wins ([5166dad](https://github.com/mctlhq/mctl-alice/commit/5166dad939a4395c870adbec7ce6810cf315e620))
* **dialogs:** no extra fields beside a status, note must name the service ([f25238e](https://github.com/mctlhq/mctl-alice/commit/f25238e796b79d50539d7f21788cccf3bf811976))
* **dialogs:** no unhandled rejection after close; strict null and type ([6c8bf67](https://github.com/mctlhq/mctl-alice/commit/6c8bf67057542ff6febb49c57414857b895b07fd))
* **dialogs:** not-found needs the API's note; no two services that sound alike ([df17fca](https://github.com/mctlhq/mctl-alice/commit/df17fcaa3b30a0ac9e748b547b39ef1e45e780f4))
* **dialogs:** only a lone trailing CR waits for its LF ([c84a7bb](https://github.com/mctlhq/mctl-alice/commit/c84a7bbb17535b528938d70abf571de21bad0460))
* **dialogs:** only real ArgoCD states; refuse repeated keys in JSON-RPC ([52543a2](https://github.com/mctlhq/mctl-alice/commit/52543a240581f458f9362e31f9f2413e59ae5d18))
* **dialogs:** pass an MCP error status on at once, body capped lazily ([1909845](https://github.com/mctlhq/mctl-alice/commit/1909845125e792ad0266eea44fed1c66f6c457fd))
* **dialogs:** pass only checked whole events to the SDK; hedge not-found ([8f90546](https://github.com/mctlhq/mctl-alice/commit/8f905460d493afa9e52359fbdfeba6f8fd1e8f44))
* **dialogs:** read Content-Type as the SDK does in strictJsonFetch ([4be717d](https://github.com/mctlhq/mctl-alice/commit/4be717d7da610da46e4a126440e8da94d6e0883b))
* **dialogs:** read only the mctl API's own fields; words by code point ([37b8c9b](https://github.com/mctlhq/mctl-alice/commit/37b8c9b3411bad216f167dad7c3f8cb705870f89))
* **dialogs:** refuse MCP redirects; ok only for healthy and synced ([b919b19](https://github.com/mctlhq/mctl-alice/commit/b919b19b0cc37d1da78d1879e7ece3780315f6fd))
* **dialogs:** refuse over-long utterances, require one text block; deterministic close test ([bd5e24d](https://github.com/mctlhq/mctl-alice/commit/bd5e24d6ff040a224abb11df632ee2a5aecdc33e))
* **dialogs:** repeated keys refused in DIALOGS_SKILLS; bounded event buffer ([e72e1b0](https://github.com/mctlhq/mctl-alice/commit/e72e1b0d5a6e50b3e7c278e11de1e2458b240574))
* **dialogs:** strict skill entries; non-text phrase fields are malformed ([683fbcd](https://github.com/mctlhq/mctl-alice/commit/683fbcd07f89365229aaae1df9930c0bede299e6))
* **dialogs:** text must agree with structuredContent; names and aliases kept as typed ([8cc116f](https://github.com/mctlhq/mctl-alice/commit/8cc116fa4a0c0d55b6ffa3a1e9ddd8bb5d9c7432))
* **dialogs:** typed fields, text-only results, "_" and dashes join words ([eae7d53](https://github.com/mctlhq/mctl-alice/commit/eae7d53fc5019cfcffe069dc2fb81d761cc04688))
* **dialogs:** unambiguous not-found answers, whole-word help and names ([d5186cf](https://github.com/mctlhq/mctl-alice/commit/d5186cf63bbe66571e7ba04ed792f15d6668a579))
* **dialogs:** version_unknown outcome; cap MCP error bodies ([5a18c53](https://github.com/mctlhq/mctl-alice/commit/5a18c534fb6a46dbf61b6478daa8d1e0079560e8))
* **dialogs:** whole status for the asked service; code-given skills checked ([222fa9c](https://github.com/mctlhq/mctl-alice/commit/222fa9cc8f6100cfaec7c078282c70a013ae43c1))
* **dialogs:** whole-word configured names, typed names kept whole; steady socket test ([5282488](https://github.com/mctlhq/mctl-alice/commit/5282488d8f81e260aeb87e5fcbb5a76708aa1a4e))

## [2.23.0](https://github.com/mctlhq/mctl-alice/compare/2.22.1...2.23.0) (2026-12-11)


### Features

* **setup:** list Codex among the tested clients ([5db32f1](https://github.com/mctlhq/mctl-alice/commit/5db32f106d4c283d2b55d611eab625d28bae07c2))
* **setup:** list Codex among the tested clients ([f99422b](https://github.com/mctlhq/mctl-alice/commit/f99422b57c62b4cd00f8b33cf82fe6c81f00c283))

## [2.22.1](https://github.com/mctlhq/mctl-alice/compare/2.22.0...2.22.1) (2026-12-04)


### Bug Fixes

* **watchdog:** look the account up by its Yandex account ID ([44b0318](https://github.com/mctlhq/mctl-alice/commit/44b0318b44d15821335c0ac30c3119d5c6088423))
* **watchdog:** look the account up by its Yandex account ID ([d0c2ee4](https://github.com/mctlhq/mctl-alice/commit/d0c2ee4c5ffdd03398d511e1d03430b71a485a47)), closes [#230](https://github.com/mctlhq/mctl-alice/issues/230)

## [2.22.0](https://github.com/mctlhq/mctl-alice/compare/2.21.0...2.22.0) (2026-12-04)


### Features

* watchdog that keeps a configured smart socket on ([2816463](https://github.com/mctlhq/mctl-alice/commit/28164635bfca861d6b4323cebb4f5a60358bc575))
* watchdog that keeps a configured smart socket on ([c687c39](https://github.com/mctlhq/mctl-alice/commit/c687c39abaf6d487ddc7bb37855c7506d02d8f51))

## [2.21.0](https://github.com/mctlhq/mctl-alice/compare/2.20.3...2.21.0) (2026-12-03)


### Features

* **auth:** optional allowlist for OAuth client hosts ([53079dd](https://github.com/mctlhq/mctl-alice/commit/53079ddd1a85f9d6d05b3413aeb3d81ac139ab9a))
* **auth:** optional allowlist for OAuth client hosts ([31c35ea](https://github.com/mctlhq/mctl-alice/commit/31c35eaeddfeca90deeae9bab2653f39df2f0c93))

## [2.20.3](https://github.com/mctlhq/mctl-alice/compare/2.20.2...2.20.3) (2026-11-29)


### Bug Fixes

* check playback actions against commandMap own keys ([b383fa4](https://github.com/mctlhq/mctl-alice/commit/b383fa4c95f68e3c835124ec166edeb83097b86c))
* send alice_media_control through the narrow Quasar path ([19d512a](https://github.com/mctlhq/mctl-alice/commit/19d512a9cf62b47a9f38f1dc1ccc98c1e51b28f3))
* send alice_media_control through the narrow Quasar path ([b8b2326](https://github.com/mctlhq/mctl-alice/commit/b8b23269bd8f0b9a85f70919683da05b877b0b2e))

## [2.20.2](https://github.com/mctlhq/mctl-alice/compare/2.20.1...2.20.2) (2026-11-28)


### Bug Fixes

* give alice_set_volume the narrow Quasar path under iot:control ([b9b7d14](https://github.com/mctlhq/mctl-alice/commit/b9b7d144acda5a12d351408cb5812637f8692ed3))
* give alice_set_volume the narrow Quasar path under iot:control ([244ee6f](https://github.com/mctlhq/mctl-alice/commit/244ee6f378e11be82775535ce1d559c4a485c846)), closes [#218](https://github.com/mctlhq/mctl-alice/issues/218)

## [2.20.1](https://github.com/mctlhq/mctl-alice/compare/2.20.0...2.20.1) (2026-11-27)


### Bug Fixes

* give iot:control grants the Quasar path for play_music only ([718d850](https://github.com/mctlhq/mctl-alice/commit/718d850f6ab61a5dd85aa28d909aebcaa36eba86))
* give iot:control grants the Quasar path for play_music only ([69b3810](https://github.com/mctlhq/mctl-alice/commit/69b38104a195a4a0b39f775b0eae95c426170c59)), closes [#213](https://github.com/mctlhq/mctl-alice/issues/213)

## [2.20.0](https://github.com/mctlhq/mctl-alice/compare/2.19.0...2.20.0) (2026-11-27)


### Features

* play music through the Quasar scenario when IoT has no text_action ([42db525](https://github.com/mctlhq/mctl-alice/commit/42db525274400e5d0952bb8fc27aacd265d26fb4))
* play music through the Quasar scenario when IoT has no text_action ([ba8d983](https://github.com/mctlhq/mctl-alice/commit/ba8d983be3a2f96a2621597f04e8783d23726f20)), closes [#213](https://github.com/mctlhq/mctl-alice/issues/213)

## [2.19.0](https://github.com/mctlhq/mctl-alice/compare/2.18.0...2.19.0) (2026-11-24)


### Features

* **tools:** add alice_play_music, list every device, refuse bad values ([04df5b3](https://github.com/mctlhq/mctl-alice/commit/04df5b355f892e50c4e5058f029ea0b2bec066b9))
* **tools:** alice_play_music, ids for every device, refuse instead of clamp ([5f6755b](https://github.com/mctlhq/mctl-alice/commit/5f6755b7ae9e8764952dad4e5cb7eaabc78ca48c))


### Bug Fixes

* **tools:** compare alice_play_music query words in one script and form ([ac28a08](https://github.com/mctlhq/mctl-alice/commit/ac28a0851648b3b098be27334f16501c71c50b0e))
* **tools:** keep a second request out of the alice_play_music query ([6bd033f](https://github.com/mctlhq/mctl-alice/commit/6bd033fc72940acd60bd4297957dd59ac49f5e71))

## [2.18.0](https://github.com/mctlhq/mctl-alice/compare/2.17.1...2.18.0) (2026-11-24)


### Features

* **tools:** add read-only alice_get_my_identity tool ([148cab1](https://github.com/mctlhq/mctl-alice/commit/148cab11f31c870f9905d2085731cae3c1124454))
* **tools:** add read-only alice_get_my_identity tool ([53ab30a](https://github.com/mctlhq/mctl-alice/commit/53ab30a8f44045a13c0a0b102d5a4bb346e16ae1))
* **tools:** commit the tool surface and guard the PA pin ([6252c50](https://github.com/mctlhq/mctl-alice/commit/6252c5084b8b32ad0fff6fbffd89e27ed5c6bea8)), closes [#191](https://github.com/mctlhq/mctl-alice/issues/191)
* **tools:** tool-surface descriptor and PA pin drift guard ([7163af5](https://github.com/mctlhq/mctl-alice/commit/7163af5e2b8b15734b441a77e1585b7121d6cfc1))


### Bug Fixes

* **tools:** keep annotation key order stable for pinned tools ([673729c](https://github.com/mctlhq/mctl-alice/commit/673729c530052db4cba336b4e1516bf5819acb41))

## [2.17.1](https://github.com/mctlhq/mctl-alice/compare/2.17.0...2.17.1) (2026-11-23)


### Bug Fixes

* **oauth:** leave the consent form through a refresh, not a redirect ([99522a5](https://github.com/mctlhq/mctl-alice/commit/99522a5d8cddeec795646a3e85efccbd0e5578cf))
* **oauth:** leave the consent form through a refresh, not a redirect ([28b8b4e](https://github.com/mctlhq/mctl-alice/commit/28b8b4e5c3161a5881c6e3c42d26d70b71589900)), closes [#197](https://github.com/mctlhq/mctl-alice/issues/197)

## [2.17.0](https://github.com/mctlhq/mctl-alice/compare/2.16.0...2.17.0) (2026-11-23)


### Features

* **seo:** add FAQ and setup guide for ChatGPT and Yandex Station integration ([3d005e1](https://github.com/mctlhq/mctl-alice/commit/3d005e198349307c23c6689254d7e2b258fc9fc5))
* **seo:** add FAQ and setup guide for ChatGPT and Yandex Station integration ([2adcb67](https://github.com/mctlhq/mctl-alice/commit/2adcb67bfb80eae48884e7ce057ff2434c234524))


### Bug Fixes

* **seo:** dynamic slot for MCP URL in setup guide copy ([47e05f9](https://github.com/mctlhq/mctl-alice/commit/47e05f9df0fee061cd9d1f525013fd17eedf6039))

## [2.16.0](https://github.com/mctlhq/mctl-alice/compare/2.15.1...2.16.0) (2026-11-21)


### Features

* **logging:** one JSON line per request and per tool call ([a1428cc](https://github.com/mctlhq/mctl-alice/commit/a1428cc043c894425a1b5371f1c97d48b2bbe248))
* **logging:** one JSON line per request and per tool call ([a096cbe](https://github.com/mctlhq/mctl-alice/commit/a096cbe6041461b5267984b05487fa75ec938f4b))
* **tools:** annotate all 12 tools; keep the history tool off the portal ([efa0f93](https://github.com/mctlhq/mctl-alice/commit/efa0f93e6cd23c692031402270d6ccf6a9a809f3))
* **tools:** annotate all 12 tools; keep the history tool off the portal ([ed24424](https://github.com/mctlhq/mctl-alice/commit/ed24424dd695af677f0e84cea0f245f7b0a1e9d2))

## [2.15.1](https://github.com/mctlhq/mctl-alice/compare/2.15.0...2.15.1) (2026-11-18)


### Bug Fixes

* **a11y:** contrast of the BETA chip on a light OS and the footer link ([8f0c9b7](https://github.com/mctlhq/mctl-alice/commit/8f0c9b781006e091c5df8fc3f24068c8f27a3901))
* **a11y:** contrast of the BETA chip on a light OS and the footer link ([65d360a](https://github.com/mctlhq/mctl-alice/commit/65d360a4975f58d4d6f763e6ac14128fac5c74cc))

## [2.15.0](https://github.com/mctlhq/mctl-alice/compare/2.14.0...2.15.0) (2026-11-18)


### Features

* **site:** English gets its own crawlable URLs under /en/ ([61da081](https://github.com/mctlhq/mctl-alice/commit/61da0818af79f07e1e1490b2e94cd315357ffd13))


### Bug Fixes

* **web:** trim home meta description to under 160 chars ([cbaeb41](https://github.com/mctlhq/mctl-alice/commit/cbaeb41604adb7a35a1a81dbfbac2c0f5df7c543))
* **web:** trim home meta description to under 160 chars ([7a0d3ff](https://github.com/mctlhq/mctl-alice/commit/7a0d3ff965e1c1329678fe77b60aff4409cbf2e9))

## 2.11.2 (2026-11-06)

- Say that backups last about 14 days rather than at most 14 days (#160).

## 2.11.1 (2026-11-06)

- Name the operator and a contact address on the privacy page (#158).

## 2.11.0 (2026-11-06)

- Correct public claims about analytics, tenant isolation and scenario removal, and remove pictographs from the site (#153).
- Send HSTS on https deployments, delete expired records on a 6-hour schedule, and publish a Safe Harbor scope; the about page now lists contacts only (#155).

## 2.10.0 (2026-11-06)

- Make the bilingual Alice setup guide describe its smart-home connection intent, prerequisites and first read-only check (#152).

## 2.9.0 (2026-11-05)

- Add bilingual contextual links to Telegram MCP, the MCTL platform and platform documentation (#150).
- Align the embedded site version and asset cache keys with the release tag.

## 2.8.0 (2026-11-05)

- Support crawler HEAD requests for robots.txt and sitemap.xml (#149).

## 2.7.0 (2026-11-05)

- Add cookieless Umami tracking on public marketing and setup pages with strict CSP (#144).

## 2.6.0 (2026-11-01)

- The home-page strip counts only accounts that hold credentials and have
  connected at least one MCP client, and shows how many connected through
  ChatGPT, Claude or another client. The family comes from the client name
  given at registration, so it is a self-reported label (#142).

## 2.5.0 (2026-11-01)

- The home page shows live usage numbers (tool calls, connected accounts,
  active in the last 30 days, sessions online), served from `GET /api/stats`
  as aggregates only. A new table `tool_call_daily` is created on start; the
  call counter begins at the release (#137).
- A storage failure now logs the method, error class and code before it is
  answered 503, so an outage such as the one on 2026-10-31 names its cause
  (#138).
- The ChatGPT setup steps describe the current flow (Plugins, add a custom MCP
  server); the Developer mode path is gone (#139).
- The open-streams gauge sums one source per server and drops a closed
  server's share (#140).

## 2.4.0 (2026-11-01)

- New gauge `mctl_alice_sse_streams_open` (legacy SSE streams currently open),
  read at scrape time so a missed close cannot make it drift (#129).
- Calls answered 429, or redirected to a captcha page, now count under a new
  `blocked` upstream outcome, so Yandex throttling an egress IP can be told
  apart from Yandex being down (#134).
- `getUserInfo` shares one 15 s budget between the Yandex IoT call and the
  Quasar fallback; a hung IoT call no longer adds a further 10 s (#135).
- `/readyz` checks storage with `SELECT 1` instead of a statistics scan
  (#128), and a tool call re-checks the user's credentials at most once per
  second instead of twice, cutting database reads from 6 to 3 (#130).

## 2.3.0 (2026-11-01)

- A failed or timed-out call to Yandex now writes one `[upstream-failure]`
  log line with the upstream, outcome, elapsed time, error class, the network
  cause code (for example `ECONNRESET`) and an 8-hex tag of the user, so
  `MctlAliceUpstreamErrorRatioHigh` can be traced to a cause and to a user
  count. Messages, URLs, headers and bodies are never logged (#126).
- The landing page targets a quick-win search query and carries FAQ and
  breadcrumb structured data (#125); ecosystem services are cross-linked and
  the application schema is added (#124).

## 2.2.15 (2026-10-31)

- The landing and account pages take their design tokens from
  `@mctlhq/css` 0.19.0 (was 0.5.0); `scripts/sync-tokens.mjs` now lives in
  this repository (`npm run sync:tokens` / `check:tokens`). No visual change
  (#122).
- Dependency updates: `@hono/node-server` 2.1.5, `@modelcontextprotocol/sdk`
  1.32.2, `dotenv` 18.0.9, `body-parser` 2.4.0, `fast-uri` 3.1.9
  (#113, #114, #118, #119, #121).

## 2.2.14 (2026-10-25)

- An owner's Quasar proxy scenario keeps its own voice trigger on every
  update, so speech and text commands no longer fail with "the activation
  phrase is already in use" next to a proxy created before ownership was
  recorded (#115).

## 2.2.13 (2026-10-25)

- Quasar reads its CSRF token from `yandex.ru/iot/`: since 2026-10-23
  `yandex.ru/quasar` resets every connection, which broke speech, text
  commands and scenarios through the web session. The cookie setup guide
  links the working page (#111).

## 2.2.12 (2026-10-23)

- Runs on Node 24 LTS (base image, CI and `@types/node`) (#107).
- TypeScript 7 for builds; emitted JavaScript is unchanged (#88).
- `/readyz` runs one storage check at a time with a 3 s deadline
  (`readinessTimeoutMs`); a stalled check answers 503 instead of hanging (#108).
- Cancelled upstream calls are counted as `cancelled`, not `timeout`, and
  answer 504; Passport error bodies are always sanitised; Quasar error bodies
  are read only up to 4 KiB (#108).
- Tests never reach the network or write `./data/` (#108).

## 2.2.11 (2026-10-23)

- Telemetry retention runs in every mode, hosted included, and prunes rows of
  all owners in small batches; device history answers with a clear error in
  hosted mode (#98).
- Review follow-ups (#99): a caller's deadline is reported as a cancellation,
  not an upstream timeout; Yandex response bodies are read inside the request
  deadline (504 on a stall); Smart Home API timeouts answer 504; `/account/*`
  has its own rate-limit bucket (`RATE_LIMIT_ACCOUNT`); `/readyz` probes share
  one storage check per second; a metrics listener bind failure no longer
  stops the app and `METRICS_PORT` accepts digits only; public pages answer
  HEAD and stay indexable without a canonical URL; font URLs carry a content
  hash; hosted mode warns at startup when `PUBLIC_BASE_URL` is unset.
- Tests use a private in-memory telemetry database (#105).
- Dependencies: MCP SDK 1.32.1, zod 4.6.7, pg 8.23.1, dotenv 18.0.8,
  hono 4.13.13, ip-address 10.7.4; Vitest 5 for tests; GitHub Actions bumps
  and the reviewer workflow pin (#80-#89, #100-#104).

## 2.2.10 (2026-10-22)

- The OAuth consent page names the Yandex account being connected, explains
  each permission in plain language, warns that access covers the whole home
  and summarises retention; QR sign-in starts only on request and explains the
  broader session it grants (#92).
- Reusing a spent authorization code or a rotated refresh token revokes the
  tokens issued from that grant; client metadata fetches have an overall
  deadline; an ambiguous room in the home summary is an error (#96).
- Prometheus metrics on a separate listener (`METRICS_PORT`): HTTP status
  classes, auth failures, rate-limit hits and Yandex upstream outcomes (#93).
- Site: `/setup` guide, tested clients, data export and revocation steps,
  self-hosted fonts, og:image, sitemap, canonical links, HTML 404 for
  browsers and an accessibility pass (#95).
- Tests for code and refresh replay, concurrent refresh, client metadata
  fetch guards, ambiguous names and concurrent users (#94).

## 2.2.9 (2026-10-22)

- `CLIENT_IP_HEADER` keys rate limits by a single-valued header the proxy
  overwrites (`cf-connecting-ip` behind Cloudflare), so anonymous clients
  behind a shared ingress no longer share one budget (#90).

## 2.2.8 (2026-10-22)

- Request bodies are capped (64 KiB for forms, 1 MiB for MCP, 413 above),
  sign-in, OAuth and MCP endpoints are rate limited (429 with `Retry-After`),
  JSON-RPC batches are bounded, and every Yandex call has a timeout (504) with
  sanitized error text (502) (#75, closes #74).
- Honest data-flow and privacy text, a data inventory with retention, a
  non-affiliation disclaimer, corrected README tool list (#78).

## 2.2.7 (2026-10-22)

- Database restore runbook and the read-only `restore-check` tool (#73).

## 2.2.6 (2026-10-21)

- Self-hosted mode accepts browser requests and form posts only from its own
  origin or a loopback host; every sign-in is a one-time transaction bound to
  the browser that started it; the CLI auth helper listens on 127.0.0.1 only.

## 2.2.5 (2026-10-21)

- Encryption key ids (`ENCRYPTION_KEYS`, `ENCRYPTION_KEY_ID`) and an opt-in
  re-encryption pass for key rotation (#68).

## 2.2.4 (2026-10-21)

- Content-Security-Policy without `unsafe-inline`, CORS limited to the API
  endpoints, no shell in the local CLI, fail-closed decryption (#65).

## 2.2.3 (2026-10-21)

- Bearer secrets hashed at rest, OAuth clients bound to their redirect URIs,
  Quasar cookies bound to their account, explicit ownership of proxy
  scenarios; account deletion and logout fixed.

## 2.2.2 (2026-10-21)

- Security fix for hosted mode: requests are served only with the
  authenticated owner's credentials
  ([GHSA-xfcm-34qh-f2qg](https://github.com/mctlhq/mctl-alice/security/advisories/GHSA-xfcm-34qh-f2qg)).
