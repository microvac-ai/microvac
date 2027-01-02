# [0.2.0-rc.166](https://github.com/microvac-ai/microvac/compare/microvac-v0.2.0-rc.165...microvac-v0.2.0-rc.166) (2027-01-02)


### Features

* **publications:** compare a lot in columns and send all verdicts at once ([9945a5d](https://github.com/microvac-ai/microvac/commit/9945a5dd4f2df76c3df58b58184cddd824a1edfa))

# [0.2.0-rc.165](https://github.com/microvac-ai/microvac/compare/microvac-v0.2.0-rc.164...microvac-v0.2.0-rc.165) (2027-01-02)


### Bug Fixes

* **issue-execution-policy:** reset monitor attemptCount on kind change ([#562](https://github.com/microvac-ai/microvac/issues/562)) ([d16d831](https://github.com/microvac-ai/microvac/commit/d16d8319d97d9d2fbdab86161c08ebc5a33cd71a))


### Features

* **microvac-publications:** port Publications/Schedule/LotReview(Card) to the plugin (MON-2244) ([#563](https://github.com/microvac-ai/microvac/issues/563)) ([64ee52d](https://github.com/microvac-ai/microvac/commit/64ee52d83dff6cf76648948c4007bdcbf8f1eca4)), closes [#561](https://github.com/microvac-ai/microvac/issues/561)
* **ui-module:** extend @microvac/ui to 1.16 for the Publications page move (MON-1840) ([#561](https://github.com/microvac-ai/microvac/issues/561)) ([64cde39](https://github.com/microvac-ai/microvac/commit/64cde395bcc2bc3c3ab5ee10458d7c65acb352b5))

# [0.2.0-rc.164](https://github.com/microvac-ai/microvac/compare/microvac-v0.2.0-rc.163...microvac-v0.2.0-rc.164) (2027-01-02)


### Bug Fixes

* **watch-plan:** accept issue identifier on template proposal routes ([#560](https://github.com/microvac-ai/microvac/issues/560)) ([af3884b](https://github.com/microvac-ai/microvac/commit/af3884b55641bf18e2b63ebab9c2ec15af79d6a0))

# [0.2.0-rc.163](https://github.com/microvac-ai/microvac/compare/microvac-v0.2.0-rc.162...microvac-v0.2.0-rc.163) (2027-01-02)


### Bug Fixes

* **ui:** generate the styles that only a plugin uses, and translate "just now" ([a2d6363](https://github.com/microvac-ai/microvac/commit/a2d6363edf170905c16bf05148108c2abbc6f488))


### Features

* **home:** show the state and the progress of each subject ([aaf570d](https://github.com/microvac-ai/microvac/commit/aaf570d1e84f0bcffdd86be54be77b24878cdde8))

# [0.2.0-rc.162](https://github.com/microvac-ai/microvac/compare/microvac-v0.2.0-rc.161...microvac-v0.2.0-rc.162) (2027-01-02)


### Bug Fixes

* **sales:** keep the quota alert on the task, without a push ([2c8da07](https://github.com/microvac-ai/microvac/commit/2c8da071b3aa6c94bd4ab5e1d8a2e7ec2d1ff654))


### Features

* **ci:** compare the business rules before and after a pull request ([f2fda16](https://github.com/microvac-ai/microvac/commit/f2fda16f53c899a5dc1d8bc778264f5c138979d0))

# [0.2.0-rc.161](https://github.com/microvac-ai/microvac/compare/microvac-v0.2.0-rc.160...microvac-v0.2.0-rc.161) (2027-01-02)


### Bug Fixes

* **evidence:** do not compare a version that gives only errors ([b205e3c](https://github.com/microvac-ai/microvac/commit/b205e3cdaecf2d8080c2919213efe009fda41f3f))
* **evidence:** replace every star of a package export ([a0736e6](https://github.com/microvac-ai/microvac/commit/a0736e65b7c625233ac8c0b19a92344750af5761))
* **home:** count the open tasks of the whole tree of a subject ([fc37b23](https://github.com/microvac-ai/microvac/commit/fc37b2348be239638417eaaf097b1381dcd8c764))
* **planning:** copy the publication text with the shared helper ([fda31e8](https://github.com/microvac-ai/microvac/commit/fda31e8c7c0bd07020a0e656500e4fddfc6cd5dd))


### Features

* **decisions:** group by subject and notify emergencies only ([453927f](https://github.com/microvac-ai/microvac/commit/453927f6da7eb3c3169321bd09625a517bf7d0a5))
* **evidence:** run private functions and rules inside service files ([b0ef94b](https://github.com/microvac-ai/microvac/commit/b0ef94b540456fce18a7ef3c86cb63a64fdf2784))
* **evidence:** show a behaviour before and after a change ([d363304](https://github.com/microvac-ai/microvac/commit/d363304c5e41c28912d121ee16b6d3dcd7e7b8f9))
* **home:** add subjects and their link to a root task ([dfe8384](https://github.com/microvac-ai/microvac/commit/dfe83844ae11f90e99029892bd2df7aef6d3ae19))
* **home:** count every decision and name the period in the view by subject ([8978ebd](https://github.com/microvac-ai/microvac/commit/8978ebd7f3004f95507b916f3fd6d393f85f7eb2))
* **home:** keep the result of a task and read the home page by subject ([8d06414](https://github.com/microvac-ai/microvac/commit/8d0641435167b011d83d361b113834fb35b2fcd1))
* **home:** let agents attach a task to a subject, and people correct it ([0593ae9](https://github.com/microvac-ai/microvac/commit/0593ae9577c8cead0f43a5da4b41db922f9bb1c5))
* **home:** show the home page by subject ([80c909e](https://github.com/microvac-ai/microvac/commit/80c909ebc0bd6148a319c1bcfdc40f5d402608bc))
* **planning:** record manual publication links ([#531](https://github.com/microvac-ai/microvac/issues/531)) ([045554f](https://github.com/microvac-ai/microvac/commit/045554fe52fc68dd9a7ebcc0485fe944092a6676))
* **planning:** repousser/avancer via PATCH /schedule (MON-2211-3) ([#533](https://github.com/microvac-ai/microvac/issues/533)) ([32e8e32](https://github.com/microvac-ai/microvac/commit/32e8e3222b2484c740b54f2a791e1efa65b747dd))
* **plugins:** let a plugin route find the root of a task ([9981a54](https://github.com/microvac-ai/microvac/commit/9981a544db2760f2dc6146ffb0251ccac071e202))

# [0.2.0-rc.160](https://github.com/microvac-ai/microvac/compare/microvac-v0.2.0-rc.159...microvac-v0.2.0-rc.160) (2027-01-01)


### Features

* **planning:** advance-request banner + real menu badge (MON-2211-2) ([#530](https://github.com/microvac-ai/microvac/issues/530)) ([f3bf525](https://github.com/microvac-ai/microvac/commit/f3bf5256270f12891bcdecc76c0b7bb7de1e8e7d))

# [0.2.0-rc.159](https://github.com/microvac-ai/microvac/compare/microvac-v0.2.0-rc.158...microvac-v0.2.0-rc.159) (2027-01-01)


### Bug Fixes

* **publications:** explicit Europe/Paris time, not browser zone (MON-2211-1) ([#528](https://github.com/microvac-ai/microvac/issues/528)) ([68f7d7f](https://github.com/microvac-ai/microvac/commit/68f7d7f3f14f4996b92db15fec4274610d2f0297))


### Features

* cancel and restore planned publications ([9dfc9f1](https://github.com/microvac-ai/microvac/commit/9dfc9f1f6d91d3ac721bbf816b1cf238a3c30a3d))

# [0.2.0-rc.158](https://github.com/microvac-ai/microvac/compare/microvac-v0.2.0-rc.157...microvac-v0.2.0-rc.158) (2027-01-01)


### Bug Fixes

* **hermes:** restore quota repair after rc revert ([8ae9f81](https://github.com/microvac-ai/microvac/commit/8ae9f81ab6da22a9cd0cb736768e7dc7e2cb4fc5))
* **hermes:** run fleet reconciliation in startup background ([4f979ee](https://github.com/microvac-ai/microvac/commit/4f979eed5585e89045dd101cfb0d1f0ce5d21513))


### Features

* **publications:** add cancel/restore to the content-stage model ([f0a8c14](https://github.com/microvac-ai/microvac/commit/f0a8c1433392c9cf7786b73e243af75eb469329c))
* **publications:** cancel and restore planned content ([a930eb6](https://github.com/microvac-ai/microvac/commit/a930eb652710c5841d1d3fef81de1647c4c5dae9))
* **ui:** add the Planification page skeleton ([#524](https://github.com/microvac-ai/microvac/issues/524)) ([404426c](https://github.com/microvac-ai/microvac/commit/404426ca679f70969361bde602d3bd8bee22b834))

# [0.2.0-rc.157](https://github.com/microvac-ai/microvac/compare/microvac-v0.2.0-rc.156...microvac-v0.2.0-rc.157) (2027-01-01)


### Bug Fixes

* **hermes:** avoid concurrent fleet temporary file collisions ([79d912e](https://github.com/microvac-ai/microvac/commit/79d912ec76b75907ac188fc491085a9316c76273))
* **hermes:** fail identity probe on capability lookup error ([0c5cd1c](https://github.com/microvac-ai/microvac/commit/0c5cd1c076928e49be6bcf44a051f9568f48a442))
* **hermes:** match current quota identities during poll ([33bf57d](https://github.com/microvac-ai/microvac/commit/33bf57d34c698629a4633a74e4ff41867df3ffd2))
* **hermes:** port the agent_wip_limit lesson into paperclip-run-diagnostics ([6eb2685](https://github.com/microvac-ai/microvac/commit/6eb268520809d66e2c7edb5d9d6b8a881f8b1224))
* **hermes:** preserve cached quota measurement timestamps ([62edce3](https://github.com/microvac-ai/microvac/commit/62edce3000f50b33ff07a1b40843a0a5c14cc144))
* **hermes:** preserve per-account quota reading times ([d8fbee3](https://github.com/microvac-ai/microvac/commit/d8fbee3ca5eb8542831a422526cc42e252ab97bc))
* **hermes:** prevent quota cache timestamp regressions ([3c810b8](https://github.com/microvac-ai/microvac/commit/3c810b8c0a2bab7ed0f18f83877d747da3604379))
* **hermes:** read quota directly when identity probe fails ([3ff56ea](https://github.com/microvac-ai/microvac/commit/3ff56ea34516e559eaac1ee202e8441654c9f008))
* **hermes:** read quota profiles directly ([0faa4c5](https://github.com/microvac-ai/microvac/commit/0faa4c572c8815575e3964caf001cee92c841472))
* **hermes:** reconcile fleet links before quota polling ([3ec4722](https://github.com/microvac-ai/microvac/commit/3ec4722a0dc00e4b11b41660cd2ad79bfb4ac589))
* **hermes:** recover from future quota readings ([1fcd118](https://github.com/microvac-ai/microvac/commit/1fcd1185029e5b6762532f5c9dee08b254825740))
* **hermes:** reject future quota readings ([d2c3349](https://github.com/microvac-ai/microvac/commit/d2c33496dacfd4b81897852403dd1cfc19b9d5c6))
* **hermes:** reject identity probe when pool is unreadable ([29f1ba6](https://github.com/microvac-ai/microvac/commit/29f1ba6850deac5a956aa8c8b6c2b30635393a6b))
* **hermes:** reject incomplete anthropic identity inventory ([f42559b](https://github.com/microvac-ai/microvac/commit/f42559b7c41033f1ced74a99e38f17e4a87308ac))
* **hermes:** reject missing pooled identity tokens ([06f4a2d](https://github.com/microvac-ai/microvac/commit/06f4a2d58274f56805dd4e78e540517ed0760069))
* **hermes:** reject quota snapshots without valid time ([9d22d20](https://github.com/microvac-ai/microvac/commit/9d22d206ab409f5fb1e4439a41e5a46f2b785fea))
* **hermes:** reject unreadable ambient identity credentials ([e01a90b](https://github.com/microvac-ai/microvac/commit/e01a90bd376254a00da8a2d086cc00718d9b10f0))
* **hermes:** reject unreadable pooled identity entries ([5dcaaac](https://github.com/microvac-ai/microvac/commit/5dcaaacb8dc851f53690fed50fe5346fb6581828))
* **hermes:** reject unresolved identity provider ([029489d](https://github.com/microvac-ai/microvac/commit/029489da3859d6a558896633579915f2c6bece27))
* **hermes:** report account quota failures at admission ([a311727](https://github.com/microvac-ai/microvac/commit/a3117278d922164bd9aeecc70b37fac5a5312b56))
* **hermes:** report quota command failures at admission ([32e13fb](https://github.com/microvac-ai/microvac/commit/32e13fba8e13ef2796ce12a3d3458a334db99907))
* **hermes:** require current identity proof before sharing quota ([617e3a4](https://github.com/microvac-ai/microvac/commit/617e3a4bfd7e880d2c858ac37e87aa307261edab))
* **hermes:** retain successful duplicate quota reading ([f92d8e1](https://github.com/microvac-ai/microvac/commit/f92d8e13fd34985c3c496bc7a1aa0a0e29245504))
* **hermes:** retry profiles after invalid quota readings ([2c26615](https://github.com/microvac-ai/microvac/commit/2c26615f2733b33edca13828bde37e4633c241a5))
* **hermes:** reuse bounded quota cache on read exception ([840f7fe](https://github.com/microvac-ai/microvac/commit/840f7fea208cd1dc0daeebdb62bb858f4aee1371))
* **hermes:** scope quota failure diagnostics to provider ([1a4fdfd](https://github.com/microvac-ai/microvac/commit/1a4fdfd9c32cd90798efaa6aa003ffbd9601ba9f))
* **hermes:** share successful readings after poll errors ([74642ed](https://github.com/microvac-ai/microvac/commit/74642ed56d2dfae7c21d8d5dea1c95b9cb9c96bb))


### Features

* **hermes:** expose current quota credential identities ([603e812](https://github.com/microvac-ai/microvac/commit/603e8125437db5f7386acaf0bfc412b7615108eb))
* **hermes:** expose identity probe to quota server ([e135dda](https://github.com/microvac-ai/microvac/commit/e135dda997d1d7eb3725ce8ce86a0b764745a9a4))
* **hermes:** read current quota identities via adapter ([409c88d](https://github.com/microvac-ai/microvac/commit/409c88dbaa58943b22f5ec6451095eab506170a7))

# [0.2.0-rc.156](https://github.com/microvac-ai/microvac/compare/microvac-v0.2.0-rc.155...microvac-v0.2.0-rc.156) (2027-01-01)


### Bug Fixes

* **server:** refuse an agent interruption before the comment reopens the task ([2e4163b](https://github.com/microvac-ai/microvac/commit/2e4163bdfafa10b3e8fe778f3d1d03e31cea8fc1))

# [0.2.0-rc.155](https://github.com/microvac-ai/microvac/compare/microvac-v0.2.0-rc.154...microvac-v0.2.0-rc.155) (2026-12-29)


### Bug Fixes

* **test:** keep remote-workspace-transport git fixtures off the GitHub launcher shim ([#520](https://github.com/microvac-ai/microvac/issues/520)) ([c8868b9](https://github.com/microvac-ai/microvac/commit/c8868b9a6a34b320cddbc5196fa121def96c6581))

# [0.2.0-rc.154](https://github.com/microvac-ai/microvac/compare/microvac-v0.2.0-rc.153...microvac-v0.2.0-rc.154) (2026-12-29)


### Bug Fixes

* classify missing git refs with runtime notice ([dcf0a95](https://github.com/microvac-ai/microvac/commit/dcf0a9592bb6a4d948e5a128d3f8ef010031aada))

# [0.2.0-rc.153](https://github.com/microvac-ai/microvac/compare/microvac-v0.2.0-rc.152...microvac-v0.2.0-rc.153) (2026-12-29)


### Bug Fixes

* **server:** compact Runner provider assets in finished worktrees ([98d6b1b](https://github.com/microvac-ai/microvac/commit/98d6b1befa6bd32a4cef69f484d788bae3d0a0e9))
* **server:** registered-source fixture must satisfy paperclipConfigSchema ([#517](https://github.com/microvac-ai/microvac/issues/517)) ([5f953f7](https://github.com/microvac-ai/microvac/commit/5f953f76d4ff89bfb2fbd63bfa641e34a9d54659))

# [0.2.0-rc.152](https://github.com/microvac-ai/microvac/compare/microvac-v0.2.0-rc.151...microvac-v0.2.0-rc.152) (2026-12-29)


### Bug Fixes

* load SSH profiles with a compatible shell ([a0a0e11](https://github.com/microvac-ai/microvac/commit/a0a0e11ef49ca515ae681ab58df24d083e145c78))

# [0.2.0-rc.151](https://github.com/microvac-ai/microvac/compare/microvac-v0.2.0-rc.150...microvac-v0.2.0-rc.151) (2026-12-28)


### Bug Fixes

* **heartbeat:** stop quota_budget_wait from auto-continuing via recovery sweep ([#514](https://github.com/microvac-ai/microvac/issues/514)) ([aeb9e9e](https://github.com/microvac-ai/microvac/commit/aeb9e9e99a9d940d99d11069dd9fd1edf48e70ac))
* **microvac:** replace loader-entry publications authority with fiber identity (MON-2083) ([#479](https://github.com/microvac-ai/microvac/issues/479)) ([15cee41](https://github.com/microvac-ai/microvac/commit/15cee411d3d16a0cde69d7cdfe67b4ec1610a6f2))

# [0.2.0-rc.150](https://github.com/microvac-ai/microvac/compare/microvac-v0.2.0-rc.149...microvac-v0.2.0-rc.150) (2026-12-28)


### Features

* **publications:** decide advance requests ([bd12639](https://github.com/microvac-ai/microvac/commit/bd126394a009cc5395432dd26d6fff29726972d2))

# [0.2.0-rc.149](https://github.com/microvac-ai/microvac/compare/microvac-v0.2.0-rc.148...microvac-v0.2.0-rc.149) (2026-12-28)


### Bug Fixes

* **publications:** require approval for earlier dates ([6f3a571](https://github.com/microvac-ai/microvac/commit/6f3a5715ebd2270a6ea47db70bd6554947f9b84d))

# [0.2.0-rc.148](https://github.com/microvac-ai/microvac/compare/microvac-v0.2.0-rc.147...microvac-v0.2.0-rc.148) (2026-12-27)


### Features

* **publications:** allow authors to propose dates ([d37f47a](https://github.com/microvac-ai/microvac/commit/d37f47aa50a1c8b38a91db569dfd29efe9bd271f))

# [0.2.0-rc.147](https://github.com/microvac-ai/microvac/compare/microvac-v0.2.0-rc.146...microvac-v0.2.0-rc.147) (2026-12-27)


### Bug Fixes

* **publications:** complete lot review date fixture ([b3fdbdb](https://github.com/microvac-ai/microvac/commit/b3fdbdba354d7cbcd3686d2c15112dc9b1fded41))


### Features

* **publications:** add planning date fields ([0de4c7c](https://github.com/microvac-ai/microvac/commit/0de4c7cde7adc89cb8377a72064345aed9d0beb4))

# [0.2.0-rc.146](https://github.com/microvac-ai/microvac/compare/microvac-v0.2.0-rc.145...microvac-v0.2.0-rc.146) (2026-12-27)


### Bug Fixes

* keep manual publications out of due wake scans ([ea73efe](https://github.com/microvac-ai/microvac/commit/ea73efe104c34c9d3d7874741280e8c9c76803fe))


### Features

* **ui:** side-by-side lot review for Publications (MON-2096) ([4fddbf1](https://github.com/microvac-ai/microvac/commit/4fddbf1da62b0a8811ae6a7e05e3a21e9c72c160))

# [0.2.0-rc.145](https://github.com/microvac-ai/microvac/compare/microvac-v0.2.0-rc.144...microvac-v0.2.0-rc.145) (2026-12-27)


### Bug Fixes

* **db:** accept MON-2098 author-task index as online-compatible ([b4b09de](https://github.com/microvac-ai/microvac/commit/b4b09dedc50cf15db2db1fb0f5e23d7788ec45ea))
* **publications:** trigger a real wake for the author's task (MON-2099) ([b76a9e8](https://github.com/microvac-ai/microvac/commit/b76a9e83984b8166fe03768d375f455d244a68f1)), closes [#502](https://github.com/microvac-ai/microvac/issues/502)


### Features

* **publications:** one author task per verdict batch (MON-2098) ([8906cac](https://github.com/microvac-ai/microvac/commit/8906cac88f6320d41a9058bfa1e40a67b5562d20))

# [0.2.0-rc.144](https://github.com/microvac-ai/microvac/compare/microvac-v0.2.0-rc.143...microvac-v0.2.0-rc.144) (2026-12-27)


### Bug Fixes

* **issues:** requeue unassigned blocked tickets when their last blocker finishes ([cd6c615](https://github.com/microvac-ai/microvac/commit/cd6c615bd80b9c89e18473da1c1f2233f674ca1a))

# [0.2.0-rc.143](https://github.com/microvac-ai/microvac/compare/microvac-v0.2.0-rc.142...microvac-v0.2.0-rc.143) (2026-12-26)


### Bug Fixes

* **publications:** keep the real content.mediaUrl key from V1 ([3ddf2ac](https://github.com/microvac-ai/microvac/commit/3ddf2ac1c21a8f4a6e09c0384359b83cc8281be8))
* **publications:** preserve fields during content edits ([519abb3](https://github.com/microvac-ai/microvac/commit/519abb38fdaab086319c5723a5890d2374cc8a91))
* **publications:** read/write media in content.media, the server-controlled key ([b8c73f4](https://github.com/microvac-ai/microvac/commit/b8c73f4c7d0b03f4314977f83832631aad431600))
* **publications:** show the send date and plain type names on the page ([715074d](https://github.com/microvac-ai/microvac/commit/715074d802fb48a4004c8fdf00eee1819e03062d))
* **publications:** write dates in the app language and name types in every view ([37ae33e](https://github.com/microvac-ai/microvac/commit/37ae33e59a6884a81b4358c0f9cfb46da9f8be4d))


### Features

* **publications:** ADR 0042 content-stage cutover (MON-2104) ([db72b31](https://github.com/microvac-ai/microvac/commit/db72b31ecc58ca0fa227f094c3cae19fa9a5c89f))
* **publications:** cut UI over to ADR 0042 content-stage model ([b60c3b6](https://github.com/microvac-ai/microvac/commit/b60c3b6a9cc2134a4a258ac547d6f227df6098cc))

# [0.2.0-rc.142](https://github.com/microvac-ai/microvac/compare/microvac-v0.2.0-rc.141...microvac-v0.2.0-rc.142) (2026-12-26)


### Bug Fixes

* **budgets:** do not warn when unpriced usage already stops the work ([22ce445](https://github.com/microvac-ai/microvac/commit/22ce445e14de2c5abdbc5837b0bf0b279cb4aaee))

# [0.2.0-rc.141](https://github.com/microvac-ai/microvac/compare/microvac-v0.2.0-rc.140...microvac-v0.2.0-rc.141) (2026-12-26)


### Bug Fixes

* **worktree-seed:** accept instance-root .env predating PAPERCLIP_INSTANCE_ID ([#498](https://github.com/microvac-ai/microvac/issues/498)) ([706b5f9](https://github.com/microvac-ai/microvac/commit/706b5f92ffd027f120c1ead333325cb1893dcddb))

# [0.2.0-rc.140](https://github.com/microvac-ai/microvac/compare/microvac-v0.2.0-rc.139...microvac-v0.2.0-rc.140) (2026-12-26)


### Features

* **plugins:** delete the data of a plugin that is off for a company ([7a71140](https://github.com/microvac-ai/microvac/commit/7a7114044258ccbdc8530748e97fd29a41e5793b))

# [0.2.0-rc.139](https://github.com/microvac-ai/microvac/compare/microvac-v0.2.0-rc.138...microvac-v0.2.0-rc.139) (2026-12-26)


### Features

* **plugins:** let each company switch a plugin off for itself ([5d9093f](https://github.com/microvac-ai/microvac/commit/5d9093f9e238cea1a407d9848f8e6157650b243e))

# [0.2.0-rc.138](https://github.com/microvac-ai/microvac/compare/microvac-v0.2.0-rc.137...microvac-v0.2.0-rc.138) (2026-12-26)


### Bug Fixes

* **publications:** defer the content-stage conversion until the service supports it ([982ee61](https://github.com/microvac-ai/microvac/commit/982ee61723b9b5670e4fe7a6aa22c74ab2864dac))

# [0.2.0-rc.137](https://github.com/microvac-ai/microvac/compare/microvac-v0.2.0-rc.136...microvac-v0.2.0-rc.137) (2026-12-26)


### Features

* **publications:** verdicts table + ADR 0042 content-stage migration (MON-2103) ([#486](https://github.com/microvac-ai/microvac/issues/486)) ([8c47365](https://github.com/microvac-ai/microvac/commit/8c47365cd73e4f1811e9bfbb2d332601b1275f2a))
* **quality:** block new complexity, length and location problems ([#487](https://github.com/microvac-ai/microvac/issues/487)) ([ffe0c5a](https://github.com/microvac-ai/microvac/commit/ffe0c5a864bd8ce315b1839b7d50ed0ff42ef672))

# [0.2.0-rc.136](https://github.com/microvac-ai/microvac/compare/microvac-v0.2.0-rc.135...microvac-v0.2.0-rc.136) (2026-12-26)


### Bug Fixes

* **publications:** keep the company prefix in the Publications menu link ([2b09c73](https://github.com/microvac-ai/microvac/commit/2b09c730ce8b27a23fe5278cd24a31b4df794afa))
* **server:** recognize links to the publications page ([14e2553](https://github.com/microvac-ai/microvac/commit/14e255358fab7dab2b4b699917679f764871cde1)), closes [#483](https://github.com/microvac-ai/microvac/issues/483)


### Features

* **quality:** enforce architecture and code rules with standard tools ([021105a](https://github.com/microvac-ai/microvac/commit/021105a8885ffbd7a7c41ff1a2fcf9186bf9ae38))
* **shared:** content-stage review model for publications (ADR 0042) ([7203be3](https://github.com/microvac-ai/microvac/commit/7203be3bc881731725877b2752bd9cdd31b1a7aa))

# [0.2.0-rc.135](https://github.com/microvac-ai/microvac/compare/microvac-v0.2.0-rc.134...microvac-v0.2.0-rc.135) (2026-12-26)


### Bug Fixes

* **ui:** keep a lazy plugin page on its route while it loads ([7eeb8ab](https://github.com/microvac-ai/microvac/commit/7eeb8ab1fd0793724066bfa78fcc6e364de7627a))
* **ui:** list the Publications page in the classic sidebar ([04e5ff2](https://github.com/microvac-ai/microvac/commit/04e5ff261c6c8b1b58d33555f4a9c7af0b076981))

# [0.2.0-rc.134](https://github.com/microvac-ai/microvac/compare/microvac-v0.2.0-rc.133...microvac-v0.2.0-rc.134) (2026-12-24)


### Bug Fixes

* **hermes:** retry shared profile skill link races ([6d410e0](https://github.com/microvac-ai/microvac/commit/6d410e05ac7f890606aad1d3759049fb640d4ea1))

# [0.2.0-rc.133](https://github.com/microvac-ai/microvac/compare/microvac-v0.2.0-rc.132...microvac-v0.2.0-rc.133) (2026-12-23)


### Bug Fixes

* **ui:** label the Hermes adapter row as a Microvac plugin, not a built-in (MON-1837) ([bb3bac1](https://github.com/microvac-ai/microvac/commit/bb3bac1416326889b53cb6e2b38be62e6bc24594))

# [0.2.0-rc.132](https://github.com/microvac-ai/microvac/compare/microvac-v0.2.0-rc.131...microvac-v0.2.0-rc.132) (2026-12-23)


### Bug Fixes

* **microvac:** stop rejecting stored monitors with a disabled plugin's kind ([37bdb88](https://github.com/microvac-ai/microvac/commit/37bdb88ca0bb2c06cfd052bb9b2d031de55c673f))
* **ui:** avoid dynamic RegExp in native-select test (semgrep ReDoS) ([5497a5c](https://github.com/microvac-ai/microvac/commit/5497a5c34e021bbc642b920766eda08256473a40))
* **ui:** keep native select options readable in dark theme (MON-1824) ([0842f9a](https://github.com/microvac-ai/microvac/commit/0842f9aec54516062e7d2644c91c71181cd0dcbf))

# [0.2.0-rc.131](https://github.com/microvac-ai/microvac/compare/microvac-v0.2.0-rc.130...microvac-v0.2.0-rc.131) (2026-12-21)


### Bug Fixes

* **hermes:** share each account's quota reading across profiles ([4b5d885](https://github.com/microvac-ai/microvac/commit/4b5d885625fb5f273acb28608dfe62b507f1f868))

# [0.2.0-rc.130](https://github.com/microvac-ai/microvac/compare/microvac-v0.2.0-rc.129...microvac-v0.2.0-rc.130) (2026-12-21)


### Bug Fixes

* **hermes:** keep the turn's profile scope in the quota hook thread ([219cfe3](https://github.com/microvac-ai/microvac/commit/219cfe3baf57f93cc4b83f9435d3ada9d8787441))
* **server:** poll each Hermes provider account once per pass ([e670416](https://github.com/microvac-ai/microvac/commit/e67041670abfdf6571192b872a41d2b48c30f08d))

# [0.2.0-rc.129](https://github.com/microvac-ai/microvac/compare/microvac-v0.2.0-rc.128...microvac-v0.2.0-rc.129) (2026-12-21)


### Bug Fixes

* **heartbeat:** keep the instance token total private and indexed ([8332d79](https://github.com/microvac-ai/microvac/commit/8332d793fd3f2d6867074721522cd900e92d008f))


### Features

* **heartbeat:** daily token caps per agent and per instance ([5b140e1](https://github.com/microvac-ai/microvac/commit/5b140e1593ddbe81e1165e8646a6c6340bcca7a7))
* **hermes:** read the provider quota from Hermes itself (ADR 0041) ([2217949](https://github.com/microvac-ai/microvac/commit/22179491d28d43eba8f4d2c309e09efe107b21e0))

# [0.2.0-rc.128](https://github.com/microvac-ai/microvac/compare/microvac-v0.2.0-rc.127...microvac-v0.2.0-rc.128) (2026-12-18)


### Bug Fixes

* **publications:** post-commit activity publish + close MON-1944 contract decision ([6ca3495](https://github.com/microvac-ai/microvac/commit/6ca349533171ec0297668946ea99037ecd203bc1))

# [0.2.0-rc.127](https://github.com/microvac-ai/microvac/compare/microvac-v0.2.0-rc.126...microvac-v0.2.0-rc.127) (2026-12-18)


### Bug Fixes

* **publications:** document true _initTask window, pin internal field ([#467](https://github.com/microvac-ai/microvac/issues/467)) ([7aa22f6](https://github.com/microvac-ai/microvac/commit/7aa22f6755467cf3e26dbb9d3f26069e18f09ad3))

# [0.2.0-rc.126](https://github.com/microvac-ai/microvac/compare/microvac-v0.2.0-rc.125...microvac-v0.2.0-rc.126) (2026-12-18)


### Bug Fixes

* **publications:** close direct entry.ctx.registry.plugin() replay (MON-1996) ([a7e5431](https://github.com/microvac-ai/microvac/commit/a7e54318351d0761b3c4f5741f3ae939c1830d90))
* **publications:** distinguish reload-in-flight from disabled entry (MON-2004) ([898c39a](https://github.com/microvac-ai/microvac/commit/898c39a156994b992b0c9e4df76f7b298d1dd05f))
* **publications:** tie activation to the owner fiber's own boot ([1ef63fb](https://github.com/microvac-ai/microvac/commit/1ef63fb22c12bc66d243f251beef609a6feb40db))
* **publications:** verify caller identity against the loader's own tree ([f0dda0b](https://github.com/microvac-ai/microvac/commit/f0dda0b7689256c68ffb1fe743d77bac6bee4212))
* **publications:** verify entry's fiber-parent, not just tree membership ([bb4192d](https://github.com/microvac-ai/microvac/commit/bb4192d96715a7890b7acf8b3138c47e380381ae))
* **publications:** verify publicationsPort caller through the Cordis loader ([f143462](https://github.com/microvac-ai/microvac/commit/f143462241966f437bc6aca9f92753526e6225c7))

# [0.2.0-rc.125](https://github.com/microvac-ai/microvac/compare/microvac-v0.2.0-rc.124...microvac-v0.2.0-rc.125) (2026-12-18)


### Bug Fixes

* **microvac:** drop core OpenAPI publications spec (plugin-owned, MON-1838) ([c44e83b](https://github.com/microvac-ai/microvac/commit/c44e83b8bcf037bcb036520f6222b4ff92c11ada)), closes [#414](https://github.com/microvac-ai/microvac/issues/414)
* **publications:** protect active plugin from stale cleanup ([f57355a](https://github.com/microvac-ai/microvac/commit/f57355ae93a22547de3808636bd9e65cb5c3eb47))
* **publications:** refuse non-publications callers of publicationsPort ([e963ce7](https://github.com/microvac-ai/microvac/commit/e963ce7d99b5fbbd3a4b2be144f4290ec1578545))


### Features

* **microvac:** port Publications backend behind @microvac/plugin-publications (MON-1838) ([404b519](https://github.com/microvac-ai/microvac/commit/404b519a35791113be91c2af250fb318aa2fc120))

# [0.2.0-rc.124](https://github.com/microvac-ai/microvac/compare/microvac-v0.2.0-rc.123...microvac-v0.2.0-rc.124) (2026-12-18)


### Bug Fixes

* preserve healthy client plugins on activation failure ([3274e3c](https://github.com/microvac-ai/microvac/commit/3274e3ca9bd95d524f6eab4b4faa387cf31bcb0b))
* preserve healthy client plugins on activation failure ([6af3cd7](https://github.com/microvac-ai/microvac/commit/6af3cd7c3afdde3686fd97325f5bd563190a38e3))
* restore managed dependency lockfile ([30479a1](https://github.com/microvac-ai/microvac/commit/30479a14ac1e64f619a13e108897d785978bb41d))
* restore managed dependency lockfile ([adc8e0f](https://github.com/microvac-ai/microvac/commit/adc8e0fd9f3e77587515325fe4bc4c0798b08267))
* resync reporting lock policy after lockfile drift ([48cc352](https://github.com/microvac-ai/microvac/commit/48cc352c47e76b2aa276389aa3dbca8beeea101e)), closes [#454](https://github.com/microvac-ai/microvac/issues/454)
* sync ci-tests lane mirror with watch-plan vitest project ([5df33c1](https://github.com/microvac-ai/microvac/commit/5df33c193a4ba3f0b02dbc0c3ffcd5760accf120))
* synchronize SDK input registry with reviewed lock ([ad3396b](https://github.com/microvac-ai/microvac/commit/ad3396b33c7b12f85d9928cedf7e73b1bd1b2604))
* synchronize SDK input registry with reviewed lock ([9314a37](https://github.com/microvac-ai/microvac/commit/9314a37af26a196fddf12c67ebfa7c656b09913b))
* **watch-plan:** stop polling once a plan is absent or finished ([f0f6c47](https://github.com/microvac-ai/microvac/commit/f0f6c4773de675f256d0a623f8ee8e0df8bacf9d))


### Features

* **browser-kernel:** reconcile client plugins against a new manifest ([e6c9042](https://github.com/microvac-ai/microvac/commit/e6c9042711f25193ef07e5ef0441e4eac3c2eb48))
* **browser-kernel:** wire cross-tab plugin lifecycle sync ([9a145d1](https://github.com/microvac-ai/microvac/commit/9a145d16bf09d96104ce27d5e67682c115e48b25)), closes [#453](https://github.com/microvac-ai/microvac/issues/453)
* expose client graph invalidation in process ([6e2f9d5](https://github.com/microvac-ai/microvac/commit/6e2f9d5f3c5ca61250037576d4c2b3f2014e5952))
* read client boot graph for shell actor ([0a7a876](https://github.com/microvac-ai/microvac/commit/0a7a876d25df988f62b9eb60b46d6a80ef3f80d3))

# [0.2.0-rc.123](https://github.com/microvac-ai/microvac/compare/microvac-v0.2.0-rc.122...microvac-v0.2.0-rc.123) (2026-12-18)


### Bug Fixes

* **ci:** register plugin-probe-monitors in release manifest, update start.test default-plugins count ([be5e5ec](https://github.com/microvac-ai/microvac/commit/be5e5ec44f753c4b9dfd33bc7762a3150d731cf3))
* **microvac:** arm probe-monitors port in liveness escalation test (MON-1846) ([52041f6](https://github.com/microvac-ai/microvac/commit/52041f688e112caad0436adef533c1fd8ab50cfb)), closes [#409](https://github.com/microvac-ai/microvac/issues/409)
* **microvac:** stop probe-monitors test setup from pinning delivery-work-notifications (MON-1886) ([25a1766](https://github.com/microvac-ai/microvac/commit/25a17666765df5e03ed1a43da016c05706a34c38))
* **MON-1992:** correct pnpm-lock.yaml blob pin in source-sdk manifest ([7536124](https://github.com/microvac-ai/microvac/commit/753612458463e1ae8b9316e5a9555bfb442b3957))
* **test:** restore isolated probe monitor registration (MON-1846) ([2e85f07](https://github.com/microvac-ai/microvac/commit/2e85f077ae6d95cc58e0b1b67d4d5a2051a176aa))


### Features

* **microvac:** extract @microvac/plugin-probe-monitors (ADR 0032, MON-1846) ([0a33922](https://github.com/microvac-ai/microvac/commit/0a3392288511d116838160ff371b4305ef98cccd))

# [0.2.0-rc.122](https://github.com/microvac-ai/microvac/compare/microvac-v0.2.0-rc.121...microvac-v0.2.0-rc.122) (2026-12-17)


### Bug Fixes

* check monitor-manage authorization before watch plan substitution ([e4908b0](https://github.com/microvac-ai/microvac/commit/e4908b0a8e56a1115afd13c57dc32b2f074a2544))
* gate watch-plan substitution on authorization even when policy is replayed verbatim ([80682f8](https://github.com/microvac-ai/microvac/commit/80682f8b03ca8123a4c81fa355f51073ee23ea44)), closes [#435](https://github.com/microvac-ai/microvac/issues/435)
* guard issue watch plan routes by lifecycle ([0d1354c](https://github.com/microvac-ai/microvac/commit/0d1354c35029a4e9113df58dfe53e5215deb7a34))
* guard watch plan template routes by plugin lifecycle ([dc8e74e](https://github.com/microvac-ai/microvac/commit/dc8e74e8f46cbe30d8f308019c2071c49920fe0e))

# [0.2.0-rc.121](https://github.com/microvac-ai/microvac/compare/microvac-v0.2.0-rc.120...microvac-v0.2.0-rc.121) (2026-12-17)


### Features

* **archify:** show the diagram over the whole content area, provenance in the top bar (MON-1914) ([fde1e6a](https://github.com/microvac-ai/microvac/commit/fde1e6a0547f5da39f4cb736db4202ec0c0c0e36))
* **floorplan:** show the map over the whole content area, provenance in the top bar, without its heading and Ask box (MON-1914) ([a1a2ac2](https://github.com/microvac-ai/microvac/commit/a1a2ac280c1737f043cea8cf1bc64b2b6e893762))
* **ui:** drop main padding around full-screen pages on desktop (MON-1914) ([449972f](https://github.com/microvac-ai/microvac/commit/449972fd9380576e2f988bdbec0c3604c59a7d8d))
* **ui:** Microvac UI 1.12 adds useBreadcrumbs for plugin pages (MON-1914) ([4f8538c](https://github.com/microvac-ai/microvac/commit/4f8538c4b1a6bdf74a523f261233450bfe2cf2b8))

# [0.2.0-rc.120](https://github.com/microvac-ai/microvac/compare/microvac-v0.2.0-rc.119...microvac-v0.2.0-rc.120) (2026-12-17)


### Bug Fixes

* **server:** let a credential-less local Hermes terminal write the Summarizer revision of its live run (MON-1908) ([2445e3a](https://github.com/microvac-ai/microvac/commit/2445e3af009f0f04fc4fbbd332c3ea6b94fcf4a4))

# [0.2.0-rc.119](https://github.com/microvac-ai/microvac/compare/microvac-v0.2.0-rc.118...microvac-v0.2.0-rc.119) (2026-12-17)


### Bug Fixes

* **ci:** correct report-lock hash for lockfile after rc rebase (MON-1839) ([0b1b8d9](https://github.com/microvac-ai/microvac/commit/0b1b8d9e26a4ce94dac31366263c435af01eca89))
* **ci:** recompute report-lock hash for post-rebase lockfile (MON-1839) ([3518d9d](https://github.com/microvac-ai/microvac/commit/3518d9dad3387ec35cd156b36982cc0c3d8a87f3))
* **daneel:** register plugin-daneel in release manifest + lock policy (MON-1839) ([d3149a6](https://github.com/microvac-ai/microvac/commit/d3149a6a8056004c481cb8dee54ec187a21314b5))
* **server:** register runtime monitor kinds in issue-monitors test ([cbe2282](https://github.com/microvac-ai/microvac/commit/cbe22824f51ac344b54462e3ea5a6d34a89d7bb6)), closes [#401](https://github.com/microvac-ai/microvac/issues/401)
* **server:** register runtime monitor kinds in probe-monitors policy test ([4d261c9](https://github.com/microvac-ai/microvac/commit/4d261c9f75b05552e1939f2ba42f8e0f239e44ef)), closes [#401](https://github.com/microvac-ai/microvac/issues/401)


### Features

* **daneel:** extract Daneel into bundled plugin @microvac/plugin-daneel (MON-1839, ADR 0013) ([d1ca092](https://github.com/microvac-ai/microvac/commit/d1ca09246319222e2e92f949b88b955ae04945c1))

# [0.2.0-rc.118](https://github.com/microvac-ai/microvac/compare/microvac-v0.2.0-rc.117...microvac-v0.2.0-rc.118) (2026-12-17)


### Bug Fixes

* **ci:** register plugin-secret-requests in workspaces-b project lists ([9331ef1](https://github.com/microvac-ai/microvac/commit/9331ef12a6866d820f0308b2d7cf5d02da882ea7))
* **dashboard:** back off after a failed activity summary attempt ([7ceb09b](https://github.com/microvac-ai/microvac/commit/7ceb09befa3d9630c42fe115126e3268cf766450))
* **dashboard:** log delayed retries without stack traces ([fb3aaa2](https://github.com/microvac-ai/microvac/commit/fb3aaa28856d4720e814c6f07741bae37b622e26))
* expose home and classic dashboard navigation ([8933bca](https://github.com/microvac-ai/microvac/commit/8933bca3447900f398ff3210ae81694403dac384))
* recognize home board links ([bc015bb](https://github.com/microvac-ai/microvac/commit/bc015bbf5ec1cb4d435d584a1e4b232b29bde473))
* **summary-slots:** accept dashboard_activity as a company-scoped singleton ([1a4925a](https://github.com/microvac-ai/microvac/commit/1a4925ad2a1dcba8f9716e0879433890bb32146b))
* **watch-plan:** honor plugin state for default monitor ([1a0f615](https://github.com/microvac-ai/microvac/commit/1a0f6154cce62a077cb29067dd4989dc8d18b6fc))

# [0.2.0-rc.117](https://github.com/microvac-ai/microvac/compare/microvac-v0.2.0-rc.116...microvac-v0.2.0-rc.117) (2026-12-16)


### Bug Fixes

* **ci:** run semgrep via pipx instead of Docker Hub container (MON-1876) ([#420](https://github.com/microvac-ai/microvac/issues/420)) ([e333fb4](https://github.com/microvac-ai/microvac/commit/e333fb49ccaf51a19cd2ee9f457d1981729d94bf))
* **microvac:** register @microvac/plugin-watch-plan in release manifest (MON-1834) ([ef23f84](https://github.com/microvac-ai/microvac/commit/ef23f84de0e7c65eda7322941136ddace9e35f88))
* register pr ci monitor in test lanes ([3a6dc32](https://github.com/microvac-ai/microvac/commit/3a6dc327df832f0cc088fa5f96b0f6520c8c29aa))


### Features

* **microvac:** scaffold @microvac/plugin-watch-plan (MON-1834 tranche 1/N, ADR 0037) ([3092709](https://github.com/microvac-ai/microvac/commit/3092709cf1e0e3e5962d66cc0c345199c58f57d3))

# [0.2.0-rc.116](https://github.com/microvac-ai/microvac/compare/microvac-v0.2.0-rc.115...microvac-v0.2.0-rc.116) (2026-12-16)


### Bug Fixes

* **microvac:** register pr-ci-monitor plugin in release manifest and bundle policy ([86677ce](https://github.com/microvac-ai/microvac/commit/86677cee391bdfc2cc3545bf957232bbb51cc30c))
* **microvac:** repoint pr-ci-monitor server imports to the new plugin ([87abe3d](https://github.com/microvac-ai/microvac/commit/87abe3da8d13004746706bd82d188de8d11b2a92))
* **microvac:** sync plugin-pr-ci-monitor types.d.ts with MON-1867 extendLimits ([37e0b73](https://github.com/microvac-ai/microvac/commit/37e0b7315e65dc1a5434850db5c1f4b38566b018))
* **test:** stop blind 1s ticks in GitHub recovery pagination test (MON-1866) ([#417](https://github.com/microvac-ai/microvac/issues/417)) ([68a9c32](https://github.com/microvac-ai/microvac/commit/68a9c32ead86f1a2baf3d2842df01157c1583410))

# [0.2.0-rc.115](https://github.com/microvac-ai/microvac/compare/microvac-v0.2.0-rc.114...microvac-v0.2.0-rc.115) (2026-12-16)


### Bug Fixes

* **pr-ci-monitor:** keep waiting without a wake while checks run past the budget (MON-1867) ([b054d48](https://github.com/microvac-ai/microvac/commit/b054d48e639df67d906707384e5fa3fe1826d9e1))

# [0.2.0-rc.114](https://github.com/microvac-ai/microvac/compare/microvac-v0.2.0-rc.113...microvac-v0.2.0-rc.114) (2026-12-16)


### Bug Fixes

* **ci:** correct report-lock.json pnpm-lock.yaml hash after rc merge ([4385d50](https://github.com/microvac-ai/microvac/commit/4385d50d2e4a55732c571cd6dfdaf9d1c1c3fcee))
* **ci:** drop orphaned Sidebar.publications key, register probe monitor kind in test ([dfbe9ba](https://github.com/microvac-ai/microvac/commit/dfbe9ba38258f0d218302f5b79338bd21f4c4631))
* **ci:** register release manifest entry, monitor-kind test fixtures, SDK input pin (MON-1835) ([72f8bb8](https://github.com/microvac-ai/microvac/commit/72f8bb812660c098bf4378b008c7c56a20bd5f17))
* **heartbeat:** ne pas générer « not in () » dans l'admission secondaire (MON-1575) ([6f1f576](https://github.com/microvac-ai/microvac/commit/6f1f5764e5e4e841b865913bdf0764614174eaf2))
* **microvac:** floorplan/archify map fills real desktop height (MON-1829) ([199e6b2](https://github.com/microvac-ai/microvac/commit/199e6b2ac2c036619d88b3451a002fb351ed6908))
* **sidebar:** show starred projects under the Projects nav row (MON-1828) ([#415](https://github.com/microvac-ai/microvac/issues/415)) ([120c3a3](https://github.com/microvac-ai/microvac/commit/120c3a350e3a06830fb02bc7a62d4ea057367a69))
* **ui:** register external_service monitor kind in execution-policy test ([71fa7de](https://github.com/microvac-ai/microvac/commit/71fa7de5af2ff3b628455f5d0ba0450993cda92b)), closes [#406](https://github.com/microvac-ai/microvac/issues/406)
* **ui:** update all-companies home test for the PageSlot plugin (MON-1843) ([24c5b9a](https://github.com/microvac-ai/microvac/commit/24c5b9af141e33dc2960e78d6ece7a82944ca87a)), closes [#404](https://github.com/microvac-ai/microvac/issues/404)
* **ui:** update kernel start test for home-overview default plugin (MON-1843) ([187c25b](https://github.com/microvac-ai/microvac/commit/187c25b581bc0e84f317796987b8d010ed6e8d12))


### Features

* **microvac:** make PR CI / probe / external_service monitor kinds plugin-only (MON-1841) ([bcfad5a](https://github.com/microvac-ai/microvac/commit/bcfad5a35b8ec9bda566df4f1cf39e520ce6859c))
* **microvac:** make the Hermes adapter an activable plugin (MON-1844) ([fd874f2](https://github.com/microvac-ai/microvac/commit/fd874f24c1364e0d18beb827fa8a1511e92d420b))

# [0.2.0-rc.113](https://github.com/microvac-ai/microvac/compare/microvac-v0.2.0-rc.112...microvac-v0.2.0-rc.113) (2026-12-16)


### Bug Fixes

* **recovery:** ne pas relancer un ticket todo refusé par le plafond WIP (MON-1766/MON-1821) ([#393](https://github.com/microvac-ai/microvac/issues/393)) ([2ba75f5](https://github.com/microvac-ai/microvac/commit/2ba75f56bb2df1bc0fe075ac9e8389094f1aea0c))
* **recovery:** ne pas réveiller un waiter issue_blocker_stalled au plafond WIP (MON-1766/MON-1825) ([#395](https://github.com/microvac-ai/microvac/issues/395)) ([e80c49a](https://github.com/microvac-ai/microvac/commit/e80c49a39d42d585b3d178b84f65f551878a1d1f)), closes [#393](https://github.com/microvac-ai/microvac/issues/393)


### Performance Improvements

* **archify:** stop selecting html diagram when listing reports (MON-1830) ([a4e6858](https://github.com/microvac-ai/microvac/commit/a4e68582f5204e08d685a69d79bd150c06548d7c))

# [0.2.0-rc.112](https://github.com/microvac-ai/microvac/compare/microvac-v0.2.0-rc.111...microvac-v0.2.0-rc.112) (2026-12-16)


### Features

* **microvac:** watch plan checklist slot on task page (MON-1818) ([#391](https://github.com/microvac-ai/microvac/issues/391)) ([fd32da2](https://github.com/microvac-ai/microvac/commit/fd32da2a843e7a033c89e976238bc99167b673e9))

# [0.2.0-rc.111](https://github.com/microvac-ai/microvac/compare/microvac-v0.2.0-rc.110...microvac-v0.2.0-rc.111) (2026-12-16)


### Features

* **server:** arm project's default watch plan template on plain monitor-pr (MON-1815) ([#390](https://github.com/microvac-ai/microvac/issues/390)) ([005f37b](https://github.com/microvac-ai/microvac/commit/005f37b1e61d58d96427e0f9e2b9996f710b43b1))

# [0.2.0-rc.110](https://github.com/microvac-ai/microvac/compare/microvac-v0.2.0-rc.109...microvac-v0.2.0-rc.110) (2026-12-16)


### Features

* **server,cli:** MON-1816 watch plan template proposal cards ([fa9ee01](https://github.com/microvac-ai/microvac/commit/fa9ee0177bed14ee32b7f190fab16ff3242d5172)), closes [#388](https://github.com/microvac-ai/microvac/issues/388)

# [0.2.0-rc.109](https://github.com/microvac-ai/microvac/compare/microvac-v0.2.0-rc.108...microvac-v0.2.0-rc.109) (2026-12-16)


### Bug Fixes

* **server:** document watch-plan-templates routes in the OpenAPI spec (MON-1769) ([3cc0708](https://github.com/microvac-ai/microvac/commit/3cc07080e64f15181a782c7510d62ec29dd1e937))
* **server:** use templateId path param in watch-plan-templates OpenAPI spec (MON-1769) ([adeebec](https://github.com/microvac-ai/microvac/commit/adeebec496b44a214cec2242e2d730bbd22d1494))


### Features

* **microvac:** per-project watch plan templates CRUD (MON-1769) ([24b7f9a](https://github.com/microvac-ai/microvac/commit/24b7f9a1f0e4448be01c42b4ba8861bacc54cd6b))

# [0.2.0-rc.108](https://github.com/microvac-ai/microvac/compare/microvac-v0.2.0-rc.107...microvac-v0.2.0-rc.108) (2026-12-15)


### Bug Fixes

* **archify:** render the diagram in an opaque-origin sandboxed iframe (MON-1804) ([ff32aa0](https://github.com/microvac-ai/microvac/commit/ff32aa06e403b7c773c6dc4b9a9ea636342ceb90))
* **floorplan:** drop the referrer and device access from the map iframe (MON-1804) ([238ccd5](https://github.com/microvac-ai/microvac/commit/238ccd5e969813061d40bbb3edd3cd5ca6833396))

# [0.2.0-rc.107](https://github.com/microvac-ai/microvac/compare/microvac-v0.2.0-rc.106...microvac-v0.2.0-rc.107) (2026-12-15)


### Features

* **archify:** open a report full screen on its own board page (MON-1803) ([8b881ac](https://github.com/microvac-ai/microvac/commit/8b881acabe22d56f7ddbe9240bc7f4f513bdad29))
* **floorplan:** open a map full screen on its own board page (MON-1803) ([8ee2922](https://github.com/microvac-ai/microvac/commit/8ee2922aca357d35465f726ff079ce65f9bd840a))
* **server:** latest successful Archify and Floorplan report of a project (MON-1803) ([51acb05](https://github.com/microvac-ai/microvac/commit/51acb052ebf4bd3d22b6a3408c8a296a61062e09))
* **ui:** route Archify and Floorplan report pages (MON-1803) ([6e5801c](https://github.com/microvac-ai/microvac/commit/6e5801cfcdc20260e06f7d092fe9c0ab1c4a6487))

# [0.2.0-rc.106](https://github.com/microvac-ai/microvac/compare/microvac-v0.2.0-rc.105...microvac-v0.2.0-rc.106) (2026-12-15)


### Bug Fixes

* **archify:** scope the analysis so large repositories fit in one report ([3fbc305](https://github.com/microvac-ai/microvac/commit/3fbc3056f0207a6a5fd5af413e3bf1824cb6f2f7))
* **archify:** strip TypeScript 7-only compiler options before running Archify ([8e0d70f](https://github.com/microvac-ai/microvac/commit/8e0d70fe7fc4b775c2e9e48d909e89f2a44fb608))
* **openapi:** document POST /api/issues/{id}/watch-plan ([b4b5844](https://github.com/microvac-ai/microvac/commit/b4b5844cf2f6f904d6aa0cca593267ce2707668e))


### Features

* **microvac:** watch plan monitor-plan CLI + server arming (MON-1787) ([#381](https://github.com/microvac-ai/microvac/issues/381)) ([14cea1d](https://github.com/microvac-ai/microvac/commit/14cea1d1eecce99567f5d132ad137431a819d783))
* **microvac:** watch-plan paused-plan poller, MON-1762 e2e test, docs (MON-1787) ([#382](https://github.com/microvac-ai/microvac/issues/382)) ([a262911](https://github.com/microvac-ai/microvac/commit/a2629113d877e96b9bcda96d93951ea9946b3f92))

# [0.2.0-rc.105](https://github.com/microvac-ai/microvac/compare/microvac-v0.2.0-rc.104...microvac-v0.2.0-rc.105) (2026-12-15)


### Features

* **microvac:** wire http_content_match + external_service watch plan checks (MON-1787) ([#380](https://github.com/microvac-ai/microvac/issues/380)) ([2e97ff4](https://github.com/microvac-ai/microvac/commit/2e97ff4f0a46df11c59541a8c74dd591e8f682be))

# [0.2.0-rc.104](https://github.com/microvac-ai/microvac/compare/microvac-v0.2.0-rc.103...microvac-v0.2.0-rc.104) (2026-12-15)


### Bug Fixes

* **home-dashboard:** serve the home aggregation on its own path (MON-1636) ([babaa01](https://github.com/microvac-ai/microvac/commit/babaa012332a09e799f234e0fe3e64ee389d9771))


### Features

* **microvac:** watch plan workflow_on_sha + npm_version checks (MON-1786) ([#378](https://github.com/microvac-ai/microvac/issues/378)) ([16f2a18](https://github.com/microvac-ai/microvac/commit/16f2a184dbec848557080ee6bfda791d4bd3697a))

# [0.2.0-rc.103](https://github.com/microvac-ai/microvac/compare/microvac-v0.2.0-rc.102...microvac-v0.2.0-rc.103) (2026-12-15)


### Features

* **microvac:** pr_merge watch-plan check and head invalidation (MON-1785) ([#377](https://github.com/microvac-ai/microvac/issues/377)) ([3e33d19](https://github.com/microvac-ai/microvac/commit/3e33d193bced989bc5a75b07edf33e32540ceba2))

# [0.2.0-rc.102](https://github.com/microvac-ai/microvac/compare/microvac-v0.2.0-rc.101...microvac-v0.2.0-rc.102) (2026-12-15)


### Bug Fixes

* **publications:** CI failures on MON-1788 tranche 1 (PR [#372](https://github.com/microvac-ai/microvac/issues/372)) ([8cc32b5](https://github.com/microvac-ai/microvac/commit/8cc32b52778579184e7986c7fd07ea264624d5e8))


### Features

* **publications:** periodic wake scan for scheduled sends (MON-1792) ([c7b7298](https://github.com/microvac-ai/microvac/commit/c7b7298ecd03c875f651eb7accbcc6db1f5ad49a))
* **publications:** schema for a real wake issue at publication due date (MON-1788) ([2a86ab6](https://github.com/microvac-ai/microvac/commit/2a86ab6f89302136a3eeca204b9df878415f4d76))

# [0.2.0-rc.101](https://github.com/microvac-ai/microvac/compare/microvac-v0.2.0-rc.100...microvac-v0.2.0-rc.101) (2026-12-15)


### Bug Fixes

* **openapi:** document publications due/schedule routes (MON-1650 gap) ([e72eb9b](https://github.com/microvac-ai/microvac/commit/e72eb9b4eed740ca33a42c0ad8647897d3a76c09))


### Features

* **microvac:** watch plan monitor engine and pr_ci check decider (MON-1768) ([245042d](https://github.com/microvac-ai/microvac/commit/245042d3a5d2b1315624a75ad1d637a7a04024d5))

# [0.2.0-rc.100](https://github.com/microvac-ai/microvac/compare/microvac-v0.2.0-rc.99...microvac-v0.2.0-rc.100) (2026-12-15)


### Bug Fixes

* **home-dashboard:** decode lastActivityAt before toISOString (MON-1636) ([#374](https://github.com/microvac-ai/microvac/issues/374)) ([45515de](https://github.com/microvac-ai/microvac/commit/45515def3562f8f3a72b318a723e58fd340dfd17))


### Features

* **publications:** fil and calendrier views for scheduled sends (MON-1789) ([#373](https://github.com/microvac-ai/microvac/issues/373)) ([0c38bed](https://github.com/microvac-ai/microvac/commit/0c38bedd9b0f8604f52768f3cae885caa87b888c)), closes [#370](https://github.com/microvac-ai/microvac/issues/370)
* **publications:** scheduled send date and link-proven outcomes (MON-1650) ([#370](https://github.com/microvac-ai/microvac/issues/370)) ([1c902fd](https://github.com/microvac-ai/microvac/commit/1c902fd6be0573481f95e1ed6d7ba2db739cdeee))
* **publications:** schema for a real wake issue at publication due date (MON-1788) ([#372](https://github.com/microvac-ai/microvac/issues/372)) ([1b0112e](https://github.com/microvac-ai/microvac/commit/1b0112ee666292730e6593fcea7fd34ad94268d8))


### Performance Improvements

* **ci:** put every lane's shard weights in the server lane's unit ([821074d](https://github.com/microvac-ai/microvac/commit/821074d9c7f1fb61759dd811dd90231ee6aa0f2e))
* **ci:** refresh measured durations and lane scales from rc run 49502866993 ([f3f958a](https://github.com/microvac-ai/microvac/commit/f3f958adc1dd64370e8324fd51630544163aa99d))

# [0.2.0-rc.99](https://github.com/microvac-ai/microvac/compare/microvac-v0.2.0-rc.98...microvac-v0.2.0-rc.99) (2026-12-15)


### Bug Fixes

* **budgets:** queue concurrent policy writes instead of aborting (MON-1783) ([55ccbea](https://github.com/microvac-ai/microvac/commit/55ccbea368aaf5074070c6e3ccfb43c8a1e361fa))
* **db:** stop stale embedded PostgreSQL before reusing it at startup ([#368](https://github.com/microvac-ai/microvac/issues/368)) ([04deddf](https://github.com/microvac-ai/microvac/commit/04deddff5545102e88a9f3a7ceb313e728ad55be))
* **heartbeat:** exclude parked-monitor issues from WIP cap (MON-1766) ([#367](https://github.com/microvac-ai/microvac/issues/367)) ([acaf3bb](https://github.com/microvac-ai/microvac/commit/acaf3bb9b7180138283f2e455da10d1a2d777cde))
* **recovery:** count admission-gate cancellations in dependency-wake circuit breaker ([#366](https://github.com/microvac-ai/microvac/issues/366)) ([17865ce](https://github.com/microvac-ai/microvac/commit/17865ce34b9946e319d52d80bab654255484ccd0))
* **ui:** update stale /dashboard fallback assertions to /home ([25cd24d](https://github.com/microvac-ai/microvac/commit/25cd24de6f31afa7660ae71e922f9c485d1dab2e))


### Features

* **microvac:** macro overview home page, mono-company (MON-1636) ([8448b5b](https://github.com/microvac-ai/microvac/commit/8448b5b8798452e7250cc7baf8c2f95fe1bd14cd)), closes [#2](https://github.com/microvac-ai/microvac/issues/2)
* **microvac:** macro overview home, All companies mode (MON-1636) ([8556612](https://github.com/microvac-ai/microvac/commit/855661293158dd7a87f3646c3fa20215a6b79b0d)), closes [#6](https://github.com/microvac-ai/microvac/issues/6)
* **microvac:** monitor kind registry in the dispatch core (MON-1767) ([20097cf](https://github.com/microvac-ai/microvac/commit/20097cfb5db70a5cd6e5250fca05ad688420d60e))

# [0.2.0-rc.98](https://github.com/microvac-ai/microvac/compare/microvac-v0.2.0-rc.97...microvac-v0.2.0-rc.98) (2026-12-15)


### Bug Fixes

* **updates:** keep installedAt optional on the read manifest ([99e835c](https://github.com/microvac-ai/microvac/commit/99e835c5c29ae46cef9ce3baf1dc5abbb829d6ad))
* **updates:** record a version change made outside the UI as the last run ([b58ec6c](https://github.com/microvac-ai/microvac/commit/b58ec6cb7d5b918b1b5df0665111b1df95eb6ee5))

# [0.2.0-rc.97](https://github.com/microvac-ai/microvac/compare/microvac-v0.2.0-rc.96...microvac-v0.2.0-rc.97) (2026-12-15)


### Bug Fixes

* **archify:** shipper le manifest de distribution avec le package npm (MON-1762) ([#362](https://github.com/microvac-ai/microvac/issues/362)) ([f356b2a](https://github.com/microvac-ai/microvac/commit/f356b2a5780740ce7ced8b786e1f5337d156cb36)), closes [#354](https://github.com/microvac-ai/microvac/issues/354)

# [0.2.0-rc.96](https://github.com/microvac-ai/microvac/compare/microvac-v0.2.0-rc.95...microvac-v0.2.0-rc.96) (2026-12-15)


### Bug Fixes

* **hermes-adapter:** repointer les skills de flotte après le lot 3e du recentrage de company-os ([28b235f](https://github.com/microvac-ai/microvac/commit/28b235fff06a2f0d7d90617ae059c48dc30d26d2))

# [0.2.0-rc.95](https://github.com/microvac-ai/microvac/compare/microvac-v0.2.0-rc.94...microvac-v0.2.0-rc.95) (2026-12-15)


### Features

* **hermes-adapter:** carry the agents' work rules once, in the system overlay (MON-1486) ([acf509d](https://github.com/microvac-ai/microvac/commit/acf509d648e6f388934821c2f27eb513f8818af9))

# [0.2.0-rc.94](https://github.com/microvac-ai/microvac/compare/microvac-v0.2.0-rc.93...microvac-v0.2.0-rc.94) (2026-12-14)


### Bug Fixes

* **hermes:** replace skill links left by another install instead of failing the run ([3e009cd](https://github.com/microvac-ai/microvac/commit/3e009cde95b314fbccfc28a06a48d3a5b63dc7ea))


### Features

* **hermes:** ship the fleet skills and the paperclip-guard plugin with the adapter ([3eebc88](https://github.com/microvac-ai/microvac/commit/3eebc881b3f4fe4a1fed4c9b483c616dcc2789a7))

# [0.2.0-rc.93](https://github.com/microvac-ai/microvac/compare/microvac-v0.2.0-rc.92...microvac-v0.2.0-rc.93) (2026-12-14)


### Bug Fixes

* **hermes-adapter:** document the run guard's two semgrep false positives ([23be394](https://github.com/microvac-ai/microvac/commit/23be3940e7025e8a20916c5c01e3d392e503a738))


### Features

* **hermes-adapter:** run hermes chat through the adapter's own run guard ([b65e0ef](https://github.com/microvac-ai/microvac/commit/b65e0ef62c8a07e2a5fa174a229bf4d97d715bad))

# [0.2.0-rc.92](https://github.com/microvac-ai/microvac/compare/microvac-v0.2.0-rc.91...microvac-v0.2.0-rc.92) (2026-12-14)


### Features

* **archify:** publier le plugin fin Archify (MON-1762) ([#355](https://github.com/microvac-ai/microvac/issues/355)) ([aa468d4](https://github.com/microvac-ai/microvac/commit/aa468d4fd3f7217ada785f99a825083b7e11bcb9)), closes [#354](https://github.com/microvac-ai/microvac/issues/354) [#354](https://github.com/microvac-ai/microvac/issues/354)
* **floorplan:** integrate Floorplan as a thin Microvac plugin (MON-1763) ([#353](https://github.com/microvac-ai/microvac/issues/353)) ([92c6f92](https://github.com/microvac-ai/microvac/commit/92c6f9206e8246f84623921c8bee242c776719b1))

# [0.2.0-rc.91](https://github.com/microvac-ai/microvac/compare/microvac-v0.2.0-rc.90...microvac-v0.2.0-rc.91) (2026-12-14)


### Bug Fixes

* **microvac:** align UI module version tests with 1.10.0 bump (MON-1634) ([2c53857](https://github.com/microvac-ai/microvac/commit/2c53857ca24d1eccecabd23b1b3c5cf5b8b3097f))


### Features

* **microvac:** Dashboard as a disabled-by-default page plugin (MON-1634) ([cd605b8](https://github.com/microvac-ai/microvac/commit/cd605b8148a5a181e17c747b502ef9edb9bcefb3))

# [0.2.0-rc.90](https://github.com/microvac-ai/microvac/compare/microvac-v0.2.0-rc.89...microvac-v0.2.0-rc.90) (2026-12-14)


### Bug Fixes

* **archify:** run the attested entry point under the server's node with minimal read-only binds (MON-1749) ([#346](https://github.com/microvac-ai/microvac/issues/346)) ([48e9f0d](https://github.com/microvac-ai/microvac/commit/48e9f0d73f0c02ddf28b269fbfac00145bca7fc0))

# [0.2.0-rc.89](https://github.com/microvac-ai/microvac/compare/microvac-v0.2.0-rc.88...microvac-v0.2.0-rc.89) (2026-12-14)


### Features

* **microvac:** home dashboard aggregation API (MON-1635) ([b8659b8](https://github.com/microvac-ai/microvac/commit/b8659b8204f5e4fce5b7fa9058e010bb13c1af4d))

# [0.2.0-rc.88](https://github.com/microvac-ai/microvac/compare/microvac-v0.2.0-rc.87...microvac-v0.2.0-rc.88) (2026-12-14)


### Bug Fixes

* **ci:** restore green quality-release on rc (floorplan openapi, sidebar i18n keys) ([#345](https://github.com/microvac-ai/microvac/issues/345)) ([d37e4eb](https://github.com/microvac-ai/microvac/commit/d37e4eb9472ddd5612979fcf577c811bd875a7bc))
* **microvac-blocked:** count every agent_failed-badged cause for the sidebar pastille (MON-1748) ([#339](https://github.com/microvac-ai/microvac/issues/339)) ([c4eeab6](https://github.com/microvac-ai/microvac/commit/c4eeab6438230c35858e5c3d77ec8853612420f7))


### Features

* **archify:** explicit single-operator isolation declaration (MON-1749) ([#343](https://github.com/microvac-ai/microvac/issues/343)) ([7319925](https://github.com/microvac-ai/microvac/commit/7319925ef7d03f9ecfab83391f8805b69b68e02a))
* **floorplan:** schema, report service and fail-closed routes (MON-1753) ([#341](https://github.com/microvac-ai/microvac/issues/341)) ([5d49dec](https://github.com/microvac-ai/microvac/commit/5d49dec25d33a2cc576629c6c27e3299e8c1bc1e))
* **sidebar:** show hide/reorder controls only in menu customization mode ([cc0274a](https://github.com/microvac-ai/microvac/commit/cc0274a3331b7bfd1cb992780a603b285f563a4f))

# [0.2.0-rc.87](https://github.com/microvac-ai/microvac/compare/microvac-v0.2.0-rc.86...microvac-v0.2.0-rc.87) (2026-12-14)


### Bug Fixes

* **settings:** fix experimental anchor redirect losing company prefix (MON-1699) ([#337](https://github.com/microvac-ai/microvac/issues/337)) ([3e7b36e](https://github.com/microvac-ai/microvac/commit/3e7b36e22930843963e64ce1bc9a7369a797900f))

# [0.2.0-rc.86](https://github.com/microvac-ai/microvac/compare/microvac-v0.2.0-rc.85...microvac-v0.2.0-rc.86) (2026-12-14)


### Bug Fixes

* **archify:** register archify-reports routes in OpenAPI + lockfile review ([8a07262](https://github.com/microvac-ai/microvac/commit/8a072629e6c16c2699c1e222a83c99d2bd18a1aa)), closes [#299](https://github.com/microvac-ai/microvac/issues/299)
* **archify:** satisfy bundled-plugin manifest and route-root allowlist CI ([c83142c](https://github.com/microvac-ai/microvac/commit/c83142c9318d45d7daf43d43f69ca31973a8d354)), closes [#299](https://github.com/microvac-ai/microvac/issues/299)
* **archify:** stop leaking internal refusal detail to the client (MON-1690) ([f624855](https://github.com/microvac-ai/microvac/commit/f624855e5bb156ece1f95491ab7fe508072521ba))


### Features

* **archify:** company-scoped report API route (MON-1484) ([1f34419](https://github.com/microvac-ai/microvac/commit/1f3441938bce184b60879d299a48a93792ec4cd9))
* **archify:** wire Archify reports into a Microvac plugin page (MON-1484) ([d8cace4](https://github.com/microvac-ai/microvac/commit/d8cace4268d3550735fda733ec8bdffc50a06e59))

# [0.2.0-rc.85](https://github.com/microvac-ai/microvac/compare/microvac-v0.2.0-rc.84...microvac-v0.2.0-rc.85) (2026-12-14)


### Bug Fixes

* **archify:** attest version from package.json, not an unsupported --version flag (MON-1638) ([7f14b7e](https://github.com/microvac-ai/microvac/commit/7f14b7e4716f3023fd181f7575d1e7e64b3be947))
* **archify:** execute the attested binary path, not a re-resolved bare command (MON-1638) ([b8c76a2](https://github.com/microvac-ai/microvac/commit/b8c76a2bb2064453447c371011ef713a3b9c7d95))
* **archify:** read analysis from actual output directory ([596cb20](https://github.com/microvac-ai/microvac/commit/596cb205acbd46cc61b465929f9477f4cdf4756d))
* **archify:** resolve binary realpath before sandbox in archify-prepare (MON-1687) ([#308](https://github.com/microvac-ai/microvac/issues/308)) ([7ffa11a](https://github.com/microvac-ai/microvac/commit/7ffa11aa862d7945c2d94852def07070c2a56878))
* **ci:** scope quality-release concurrency per job to stop release livelock (MON-1735) ([153deba](https://github.com/microvac-ai/microvac/commit/153debae8505102bcf96d83ce2173e04b0789e5a))
* **decisions:** keep question panel neutral ([#283](https://github.com/microvac-ai/microvac/issues/283)) ([4e8b9c9](https://github.com/microvac-ai/microvac/commit/4e8b9c91e0977c8edc6c00517c8c40b3b64ff0ee))
* **heartbeat:** keep an idle instance quiet despite quota collector and cession liveness (MON-1719) ([#330](https://github.com/microvac-ai/microvac/issues/330)) ([0ed85e3](https://github.com/microvac-ai/microvac/commit/0ed85e3ebfcf715ff845235673376721258eda3d))
* **heartbeat:** keep the MON-1601 activation lock in front of the quota collector's gate (MON-1724) ([#333](https://github.com/microvac-ai/microvac/issues/333)) ([7381c5a](https://github.com/microvac-ai/microvac/commit/7381c5a0ea08e838ba5267b3a24b998b2ac1930e))
* **i18n:** remove orphaned InstanceExperimentalSettings locale keys (MON-1709) ([#316](https://github.com/microvac-ai/microvac/issues/316)) ([d2cf16c](https://github.com/microvac-ai/microvac/commit/d2cf16cf0f8a65b81b4885f9bd74c29dda1c1e7f)), closes [#310](https://github.com/microvac-ai/microvac/issues/310)
* **inbox:** restore parent/child tree on Recent/Unread/All (MON-1662) ([#328](https://github.com/microvac-ai/microvac/issues/328)) ([1157428](https://github.com/microvac-ai/microvac/commit/1157428a47ec43f23701686468c075be3dc9db23))
* **MON-1679:** repair CI breakage from daily-cap dashboard signal ([3e49054](https://github.com/microvac-ai/microvac/commit/3e49054d063e4b1f8dc51c6251d97a37e80a1c2d))
* **openapi:** declare PATCH publications/{id}/content route (MON-1729) ([#331](https://github.com/microvac-ai/microvac/issues/331)) ([946c201](https://github.com/microvac-ai/microvac/commit/946c2013a92bbe2a38347ff67f3dad7688ae9eb3))
* preserve verdict button hues on neutral surfaces ([#284](https://github.com/microvac-ai/microvac/issues/284)) ([7cb66b7](https://github.com/microvac-ai/microvac/commit/7cb66b741260745cf704bd9573d26a63a18fd3e7))
* **server:** declare publications routes in the OpenAPI spec (MON-1700) ([#309](https://github.com/microvac-ai/microvac/issues/309)) ([ee38951](https://github.com/microvac-ai/microvac/commit/ee38951a347f4b288c76868d527e806243227536))
* **server:** dedupe publications OpenAPI registration after rc merge (MON-1679) ([aeada22](https://github.com/microvac-ai/microvac/commit/aeada2226cf76cb674b635afd7cca362eb0f5266))
* **server:** register publications routes in OpenAPI spec (MON-1679) ([058ebbb](https://github.com/microvac-ai/microvac/commit/058ebbbbe2a2c31672998797d2e3235bd18c25b4)), closes [MON-1676/#297](https://github.com/microvac-ai/microvac/issues/297)
* **settings:** restore developer-mode imports lost in rc merge ([9d9f53a](https://github.com/microvac-ai/microvac/commit/9d9f53a82bc1beff6b5c92f351b5cdb399e184e1))
* **ui:** clarify selected verdict actions ([#282](https://github.com/microvac-ai/microvac/issues/282)) ([7122dd4](https://github.com/microvac-ai/microvac/commit/7122dd410e517ffc5fd9c80b8225eeb5bca4df1e))


### Features

* **adapters:** inject Microvac global policies in codex-local/claude-local inline prompts (MON-1708) ([#323](https://github.com/microvac-ai/microvac/issues/323)) ([b2928ad](https://github.com/microvac-ai/microvac/commit/b2928ad023fe18f8b573dccdac25fcf9d41c0927)), closes [MON-1611/#305](https://github.com/microvac-ai/microvac/issues/305)
* **adapters:** wire Microvac global policies into grok-local and opencode-local (MON-1706) ([#321](https://github.com/microvac-ai/microvac/issues/321)) ([2f229a7](https://github.com/microvac-ai/microvac/commit/2f229a7ac2001f7aec771d992bddb7b5217df4f3))
* **archify:** wire analysis orchestration behind company boundary (MON-1638) ([33a4dd4](https://github.com/microvac-ai/microvac/commit/33a4dd43a421508fc0b603009426fc78498b854c))
* **budgets:** periodic AI-account quota-usage collector (MON-1659) ([#303](https://github.com/microvac-ai/microvac/issues/303)) ([c0d4d0b](https://github.com/microvac-ai/microvac/commit/c0d4d0b03d9c66317b44906bec788197a54cc528)), closes [#295](https://github.com/microvac-ai/microvac/issues/295)
* **budgets:** quota budget threshold UI (MON-1661) ([#300](https://github.com/microvac-ai/microvac/issues/300)) ([7430fff](https://github.com/microvac-ai/microvac/commit/7430fff0f4acc25c13b2347fafcee265ebdb0d52))
* **cli:** expose executionPolicy.monitor for github_workflow_run and external_service (MON-1734) ([25ed025](https://github.com/microvac-ai/microvac/commit/25ed0255109c5b96304696bd18a8e36ccc82aeb7))
* **diagnostics:** expose daily-cap-with-pending-work via diagnostics API (MON-1727) ([#332](https://github.com/microvac-ai/microvac/issues/332)) ([47e00c9](https://github.com/microvac-ai/microvac/commit/47e00c9ea3038fa67daea72e023eb95701d923b7))
* **heartbeat:** admit runs against the quota budget threshold (MON-1660) ([#324](https://github.com/microvac-ai/microvac/issues/324)) ([f91d799](https://github.com/microvac-ai/microvac/commit/f91d7992cd721e2e2476ba6a7227b552e1099e17))
* **heartbeat:** cap agent work-in-progress tickets (MON-1668) ([#293](https://github.com/microvac-ai/microvac/issues/293)) ([fd1814d](https://github.com/microvac-ai/microvac/commit/fd1814d7e8359cf0c9810686d68bd0d81cd5c5f8))
* **heartbeat:** exhaustive window check + sleep-aware disclosure (MON-1601) ([9b2c5ab](https://github.com/microvac-ai/microvac/commit/9b2c5ab379973f8810ef2cb21a6720716e936c7c))
* **inbox:** indented parent/child tree on the Blocked tab (MON-1720) ([#329](https://github.com/microvac-ai/microvac/issues/329)) ([a30ace2](https://github.com/microvac-ai/microvac/commit/a30ace220fb41eb99a1971f52514de1deefd71ef))
* **microvac:** global policies Settings page (list, toggles, journal) ([#313](https://github.com/microvac-ai/microvac/issues/313)) ([09e8ab9](https://github.com/microvac-ai/microvac/commit/09e8ab93a83b2b37f19f041d1bbdd3aa4605e34c))
* **microvac:** inject global policies prompt block in cursor-local and cursor-cloud (MON-1705) ([#320](https://github.com/microvac-ai/microvac/issues/320)) ([d201205](https://github.com/microvac-ai/microvac/commit/d20120585348856cd2f70d56514e30f51b732bb9)), closes [#311](https://github.com/microvac-ai/microvac/issues/311)
* **policies:** global policy state, journal and CI guard switch (MON-1656) ([#294](https://github.com/microvac-ai/microvac/issues/294)) ([61a4f28](https://github.com/microvac-ai/microvac/commit/61a4f28e217dac27f2b1c353ee1d2ed1ff0c3baf))
* **policies:** inject global policies block into ACPX prompt (MON-1611) ([#305](https://github.com/microvac-ai/microvac/issues/305)) ([9ff0ff4](https://github.com/microvac-ai/microvac/commit/9ff0ff4a2e612962617c6f03b70d49fe1eb1a21f))
* **policies:** inject global policies block into Hermes prompts ([#311](https://github.com/microvac-ai/microvac/issues/311)) ([d874e88](https://github.com/microvac-ai/microvac/commit/d874e88b4e9969eff94fa79a5587c0da7d1e489a)), closes [MON-1611/#305](https://github.com/microvac-ai/microvac/issues/305)
* **policies:** inject global policies block into pi-local and openclaw-gateway prompts (MON-1707) ([4fc4662](https://github.com/microvac-ai/microvac/commit/4fc4662783287c7744eb430d8c794d2b9b144c7b))
* **publications:** add direct content-edit endpoint (MON-1649) ([#325](https://github.com/microvac-ai/microvac/issues/325)) ([ddce82f](https://github.com/microvac-ai/microvac/commit/ddce82f2fc6e62f295b698fabc6c42201be0bd0f))
* **publications:** build Publications V1 UI (MON-1718) ([#326](https://github.com/microvac-ai/microvac/issues/326)) ([c514c24](https://github.com/microvac-ai/microvac/commit/c514c24b1cbc42421e7cf2007c5b824b3aa91066))
* **server:** Publications service + API routes (MON-1676) ([#297](https://github.com/microvac-ai/microvac/issues/297)) ([f8db112](https://github.com/microvac-ai/microvac/commit/f8db112159d670bf0147d0a93fb2ecbdd81f9b2a))
* **settings:** add Features page for 10 experimental toggles (MON-1697) ([ab72fa1](https://github.com/microvac-ai/microvac/commit/ab72fa1e934150eaa75cfff26b372ad94b2045f9))
* **settings:** move Appearance > Interface toggles off Experimental (MON-1632.2) ([#310](https://github.com/microvac-ai/microvac/issues/310)) ([89a39c1](https://github.com/microvac-ai/microvac/commit/89a39c15f2bb41db55c83a6a4ee2ecdbf47ed316))
* **settings:** move Connections toggles off Experimental (MON-1632.4) ([#315](https://github.com/microvac-ai/microvac/issues/315)) ([023f2a1](https://github.com/microvac-ai/microvac/commit/023f2a1c8dc285f42771e2b9f7ed981f92b246df))
* **settings:** move Environments toggles off Experimental (MON-1632.3) ([#312](https://github.com/microvac-ai/microvac/issues/312)) ([8583173](https://github.com/microvac-ai/microvac/commit/8583173cf3b1508e57271fca8993113880c163c2))
* **settings:** new Developer settings page (MON-1632.6) ([#318](https://github.com/microvac-ai/microvac/issues/318)) ([6cd3079](https://github.com/microvac-ai/microvac/commit/6cd307957f09e416bb3f7bc621482e2bfce3ccf4))
* **settings:** reduce Experimental to 5 keys + anchor redirects (MON-1699) ([#327](https://github.com/microvac-ai/microvac/issues/327)) ([9397d9a](https://github.com/microvac-ai/microvac/commit/9397d9a1e309487f8af2dd646cdb854613d4c023))
* **settings:** settings taxonomy + generalized toggle card (MON-1632.1) ([57d14f6](https://github.com/microvac-ai/microvac/commit/57d14f60eed0c3dbd94d97ac6e475711375a018d))

# [0.2.0-rc.84](https://github.com/microvac-ai/microvac/compare/microvac-v0.2.0-rc.83...microvac-v0.2.0-rc.84) (2026-12-13)


### Features

* **attention:** alert when a capped agent still has pending work ([#292](https://github.com/microvac-ai/microvac/issues/292)) ([844c8be](https://github.com/microvac-ai/microvac/commit/844c8bebd03abdca312a5af37f48b6759d1819e9))
* **db:** add publications table (MON-1674) ([#291](https://github.com/microvac-ai/microvac/issues/291)) ([b6e2c0d](https://github.com/microvac-ai/microvac/commit/b6e2c0d3ff78cc94d2bf4e69d616f06673f1b053))

# [0.2.0-rc.83](https://github.com/microvac-ai/microvac/compare/microvac-v0.2.0-rc.82...microvac-v0.2.0-rc.83) (2026-12-13)


### Features

* **budgets:** quota_percent policy contract (MON-1658) ([#290](https://github.com/microvac-ai/microvac/issues/290)) ([ff15299](https://github.com/microvac-ai/microvac/commit/ff15299509e5119836d34f4494052c48b5c34db1))

# [0.2.0-rc.82](https://github.com/microvac-ai/microvac/compare/microvac-v0.2.0-rc.81...microvac-v0.2.0-rc.82) (2026-12-13)


### Bug Fixes

* preserve publication review and outcome guards ([#285](https://github.com/microvac-ai/microvac/issues/285)) ([b12b0cb](https://github.com/microvac-ai/microvac/commit/b12b0cb07bda2c7c71bc8546d9b1f0d05028fa62))
* show manual pause in project list ([#281](https://github.com/microvac-ai/microvac/issues/281)) ([8e4545e](https://github.com/microvac-ai/microvac/commit/8e4545e77d2a47ad7f72b5b6bc66d445d960334c))

# [0.2.0-rc.81](https://github.com/microvac-ai/microvac/compare/microvac-v0.2.0-rc.80...microvac-v0.2.0-rc.81) (2026-12-12)


### Bug Fixes

* **server:** keep a mode's run settings when its task gets an agent ([8a62614](https://github.com/microvac-ai/microvac/commit/8a6261461ba385fdb2414e357de0814e3ed604fe))
* **server:** type the merge-on-green post-commit actions as mutable (MON-1665) ([152afd5](https://github.com/microvac-ai/microvac/commit/152afd5e5b2fa4224a9a1f375317e0a0c4731e4a))
* **task-routing:** never replace or drop run settings already on a task ([513b8b5](https://github.com/microvac-ai/microvac/commit/513b8b5b558f3187828a700ea115017785c41f43))


### Features

* **cli:** add --merge-on-green to issue monitor-pr (MON-1665) ([271b650](https://github.com/microvac-ai/microvac/commit/271b6508fcae6242d902b80aeebaac5f5b8319fa))
* **runner:** accept mergeOnGreen in set_task_monitor and guide agents to it (MON-1665) ([a35e20f](https://github.com/microvac-ai/microvac/commit/a35e20f905fe9fa3fd267f40faf2555b4dd96960))
* **server:** accept mergeOnGreen only on github_pr_checks monitors (MON-1665) ([b73306a](https://github.com/microvac-ai/microvac/commit/b73306a400117e3a669afdf1ecaf646234f31eee))
* **server:** accept the routeModelForAssigned task routing setting (MON-1664) ([628ce6a](https://github.com/microvac-ai/microvac/commit/628ce6a529bc5f11dc6486b9f229d5d6805c8060))
* **server:** close the task after a merge on green without a wake (MON-1665) ([b2e4135](https://github.com/microvac-ai/microvac/commit/b2e4135916d7a9febf7fe26f1fd3bc78bb463738))
* **server:** let a task mode put run settings on its tasks ([622646d](https://github.com/microvac-ai/microvac/commit/622646d82605c04b3af5fcf9ef116e9548cdf736))
* **server:** let plugins act on a created task before its assignee wakes (MON-1664) ([b3c470d](https://github.com/microvac-ai/microvac/commit/b3c470d7a9e3d81eef2abad5660541aafa64ae20))
* **server:** merge a green pull request from the PR CI monitor (MON-1665) ([63c144f](https://github.com/microvac-ai/microvac/commit/63c144fcbfde33777aa6e6613c0f1dd2035f10df))
* **server:** task routing port finds and sets run settings of assigned tasks (MON-1664) ([ad65f94](https://github.com/microvac-ai/microvac/commit/ad65f946567ca2fed9376ad165ff51d58a9f6198))
* **shared:** add mergeOnGreen to the PR CI monitor policy (MON-1665) ([1aea4e3](https://github.com/microvac-ai/microvac/commit/1aea4e33021b9b35d97f9764901ff40c6555fd16))
* **task-routing:** choose the model of tasks created already assigned (MON-1664) ([c1a6bd8](https://github.com/microvac-ai/microvac/commit/c1a6bd876e9461ef7dcf0bdcc7ea6df217b7fd31))
* **task-routing:** panel switch for the model of tasks created assigned (MON-1664) ([020acb4](https://github.com/microvac-ai/microvac/commit/020acb48d2b3d1fe2b9bafde21a0543a5241fbe6))
* **wayfinder:** add the modelByMode setting ([513238a](https://github.com/microvac-ai/microvac/commit/513238aac27fef80f23074b4c1b332e9905aeb09))

# [0.2.0-rc.80](https://github.com/microvac-ai/microvac/compare/microvac-v0.2.0-rc.79...microvac-v0.2.0-rc.80) (2026-12-12)


### Features

* **ui:** choose task priority at creation and show it everywhere (MON-1619) ([3d88b23](https://github.com/microvac-ai/microvac/commit/3d88b23a5d63bb2eb212d70b1dfaed63c6987dff))

# [0.2.0-rc.79](https://github.com/microvac-ai/microvac/compare/microvac-v0.2.0-rc.78...microvac-v0.2.0-rc.79) (2026-12-12)


### Bug Fixes

* **sidebar:** restore full project list and hover-only nav controls in new menu ([a998740](https://github.com/microvac-ai/microvac/commit/a9987405f10055189aab47f0228f46642cfa15d3))


### Features

* **decisions:** estimate response effort ([bd6c078](https://github.com/microvac-ai/microvac/commit/bd6c0788dd2e8fe024d646a0042a52f4e39be7fe))
* **publications:** V1 data model and status guard (MON-1648) ([#278](https://github.com/microvac-ai/microvac/issues/278)) ([31ca8ba](https://github.com/microvac-ai/microvac/commit/31ca8ba9f0a38b78bdedb34d5ae82fd55852d8dd))

# [0.2.0-rc.78](https://github.com/microvac-ai/microvac/compare/microvac-v0.2.0-rc.77...microvac-v0.2.0-rc.78) (2026-12-12)


### Bug Fixes

* **archify:** CI fixes for MON-1640 — semgrep + unrelated-guarantee tests ([7b66afe](https://github.com/microvac-ai/microvac/commit/7b66afe429829baa4709ccb38521a2ebb93dcd3a)), closes [#276](https://github.com/microvac-ai/microvac/issues/276)


### Features

* **archify:** bound sandbox disk writes via cgroup io.max (MON-1640) ([0450be2](https://github.com/microvac-ai/microvac/commit/0450be2363a2a39e0193d30dd0e9348237633595))

# [0.2.0-rc.77](https://github.com/microvac-ai/microvac/compare/microvac-v0.2.0-rc.76...microvac-v0.2.0-rc.77) (2026-12-12)


### Bug Fixes

* unify scheduled monitor detection ([724919b](https://github.com/microvac-ai/microvac/commit/724919b4664d33076429116677bceb539353c1e1))


### Features

* **archify:** store per-company analysis reports with provenance (MON-1484) ([0afb5a3](https://github.com/microvac-ai/microvac/commit/0afb5a35f7424c3b8026cbb793d716894f02cd42))
* **sidebar:** customize classic menu in place ([882bc32](https://github.com/microvac-ai/microvac/commit/882bc328bef7f685fca7eb6afad4f2b8e8e7f89a))
* **sidebar:** customize classic navigation ([39b2da9](https://github.com/microvac-ai/microvac/commit/39b2da9c2a9706e780dd38fb7d684d90e11b5c0b))

# [0.2.0-rc.76](https://github.com/microvac-ai/microvac/compare/microvac-v0.2.0-rc.75...microvac-v0.2.0-rc.76) (2026-12-12)


### Bug Fixes

* **archify:** require the success path in the executor image smoke (MON-1597) ([#254](https://github.com/microvac-ai/microvac/issues/254)) ([f588ab9](https://github.com/microvac-ai/microvac/commit/f588ab9b761f433911e32138c1984a949dafe755))


### Features

* **decisions:** group and filter by attention category ([3d6fbbf](https://github.com/microvac-ai/microvac/commit/3d6fbbf5c472d02fa0c572a333c365fb41db88f3))
* default to classic streamlined workspace ([861184a](https://github.com/microvac-ai/microvac/commit/861184acb2e3472bfda6debb2b7f5dea41e8bd78))

# [0.2.0-rc.75](https://github.com/microvac-ai/microvac/compare/microvac-v0.2.0-rc.74...microvac-v0.2.0-rc.75) (2026-12-12)


### Bug Fixes

* expose run policy in agent runtime settings ([ac53d88](https://github.com/microvac-ai/microvac/commit/ac53d88c2bee056ff640eba24d1228defd8e14e6))

# [0.2.0-rc.74](https://github.com/microvac-ai/microvac/compare/microvac-v0.2.0-rc.73...microvac-v0.2.0-rc.74) (2026-12-12)


### Bug Fixes

* **task-routing:** accept agentIds on allowlist entries in settings (MON-1613) ([b77787b](https://github.com/microvac-ai/microvac/commit/b77787b674b1bb7d0e8f88d87143459e131c0a5e)), closes [#264](https://github.com/microvac-ai/microvac/issues/264)

# [0.2.0-rc.73](https://github.com/microvac-ai/microvac/compare/microvac-v0.2.0-rc.72...microvac-v0.2.0-rc.73) (2026-12-12)


### Bug Fixes

* **i18n:** expose secondary refusal translations to usage check ([a29db07](https://github.com/microvac-ai/microvac/commit/a29db07a2287d1f8c95e3b02626d74c92804088f))
* include task context in routing decisions ([#216](https://github.com/microvac-ai/microvac/issues/216)) ([18a0cf8](https://github.com/microvac-ai/microvac/commit/18a0cf85383448f3a379976e3a4ea80c55787ccf))
* **microvac:** compute a real wait reason for blocked issues (MON-1553) ([#227](https://github.com/microvac-ai/microvac/issues/227)) ([04bdf42](https://github.com/microvac-ai/microvac/commit/04bdf42260328450cd83ec0b64f37c7b4f9f15da))
* **recovery:** real blocker workspace finalization and stall wake on failure (MON-1572) ([#231](https://github.com/microvac-ai/microvac/issues/231)) ([34d7035](https://github.com/microvac-ai/microvac/commit/34d70355eaaab3c34fb989ec35f56d464d9dde87))


### Features

* **heartbeat:** durable eligibleAt wake for secondary run admission ([#261](https://github.com/microvac-ai/microvac/issues/261)) ([2b8d6de](https://github.com/microvac-ai/microvac/commit/2b8d6dee4f4104a997e968da7d3db02b366bc599)), closes [#258](https://github.com/microvac-ai/microvac/issues/258) [#256](https://github.com/microvac-ai/microvac/issues/256) [#257](https://github.com/microvac-ai/microvac/issues/257)
* **heartbeat:** expose maxSecondaryRuns in API/UI and show secondary-run refusal (MON-1600) ([2a2be29](https://github.com/microvac-ai/microvac/commit/2a2be299c4966bf8bfc03cf0b7a7914af818a893))
* **task-routing:** reserve allowlist models to some agents (MON-1613) ([59e9b85](https://github.com/microvac-ai/microvac/commit/59e9b85a87057d2d9f07390044bc3c68f9940c48))

# [0.2.0-rc.72](https://github.com/microvac-ai/microvac/compare/microvac-v0.2.0-rc.71...microvac-v0.2.0-rc.72) (2026-12-12)


### Bug Fixes

* dispatch secondary runs after primary candidates ([8e2475e](https://github.com/microvac-ai/microvac/commit/8e2475e3faa67d3b266130937249fba5b4700dc5))
* exclude secondary runs from dispatch primary capacity ([98c27e7](https://github.com/microvac-ai/microvac/commit/98c27e7f0481e30d3c57fd8abbc2b55ae39693eb))
* exclude secondary runs from primary queue projection ([3ada233](https://github.com/microvac-ai/microvac/commit/3ada2335339540727ebcff8ec66e3e17c0d3dfcb))
* exclude secondary runs from queue recovery capacity ([4e5f800](https://github.com/microvac-ai/microvac/commit/4e5f800bec3ee62abd59a4a07ed8b439543b4e7a))


### Features

* **heartbeat:** admit secondary runs atomically, primary first, fail-closed (MON-1574) ([d4d033b](https://github.com/microvac-ai/microvac/commit/d4d033bac0fbb0d611b9c80fdf86867d3733d289))

# [0.2.0-rc.71](https://github.com/microvac-ai/microvac/compare/microvac-v0.2.0-rc.70...microvac-v0.2.0-rc.71) (2026-12-12)


### Bug Fixes

* **db:** mark secondaryRunYieldDeadlineIdx concurrently in schema (MON-1591) ([3a60166](https://github.com/microvac-ai/microvac/commit/3a60166cbf3f93f0e695aae5b06fb52aae5e73f2))


### Features

* **archify:** install bubblewrap on target image, prove isolation in CI (MON-1591) ([9346d43](https://github.com/microvac-ai/microvac/commit/9346d4345e8babe6a4e1af1d4089ef21b14863f6))
* **heartbeat:** stop a secondary run past its yield deadline, queue continuation (MON-1579) ([#246](https://github.com/microvac-ai/microvac/issues/246)) ([e66d83b](https://github.com/microvac-ai/microvac/commit/e66d83b48e704fb4302fdf9d279abd4a94bb4455))

# [0.2.0-rc.70](https://github.com/microvac-ai/microvac/compare/microvac-v0.2.0-rc.69...microvac-v0.2.0-rc.70) (2026-12-12)


### Bug Fixes

* refresh all-company decisions after an answer ([#242](https://github.com/microvac-ai/microvac/issues/242)) ([542a26f](https://github.com/microvac-ai/microvac/commit/542a26f2039a5b4ece825f3873517c4710c922fe))

# [0.2.0-rc.69](https://github.com/microvac-ai/microvac/compare/microvac-v0.2.0-rc.68...microvac-v0.2.0-rc.69) (2026-12-12)


### Bug Fixes

* preserve decisions when a company feed fails ([#240](https://github.com/microvac-ai/microvac/issues/240)) ([b5b13e5](https://github.com/microvac-ai/microvac/commit/b5b13e55a880fc1f4db5922fd9aef278eb31acfe))

# [0.2.0-rc.68](https://github.com/microvac-ai/microvac/compare/microvac-v0.2.0-rc.67...microvac-v0.2.0-rc.68) (2026-12-12)


### Bug Fixes

* **all-companies:** restore native Blocked listing ([#243](https://github.com/microvac-ai/microvac/issues/243)) ([db1a715](https://github.com/microvac-ai/microvac/commit/db1a715c017ccd1b6fc506f0db8fe852b48133ce))
* allow later all-company decision pages ([#239](https://github.com/microvac-ai/microvac/issues/239)) ([d4aea5c](https://github.com/microvac-ai/microvac/commit/d4aea5c223e3691607d102c0e7cf23ff2c006be6))
* **archify:** conserve snapshots and cgroups until descendants confirmed stopped (MON-1582) ([#238](https://github.com/microvac-ai/microvac/issues/238)) ([179ac89](https://github.com/microvac-ai/microvac/commit/179ac89e9d952245c16c11488cc756a63cd2b146))
* **decisions:** link project group headings ([#233](https://github.com/microvac-ai/microvac/issues/233)) ([0606fc3](https://github.com/microvac-ai/microvac/commit/0606fc3a72cbe243f0ccf8ebfc6bba3b87656f18))
* **ui:** reserve padding for native search clear button in Inbox ([#229](https://github.com/microvac-ai/microvac/issues/229)) ([9a4465f](https://github.com/microvac-ai/microvac/commit/9a4465fe0a030f69171e05f1f7880b86addc2bc8))


### Features

* **heartbeat:** durable reconciliation of an expired secondary-run cession (MON-1583) ([#241](https://github.com/microvac-ai/microvac/issues/241)) ([17dff07](https://github.com/microvac-ai/microvac/commit/17dff07d3d1c9f7f1760f3d56ec4c26a60a79e51))

# [0.2.0-rc.67](https://github.com/microvac-ai/microvac/compare/microvac-v0.2.0-rc.66...microvac-v0.2.0-rc.67) (2026-12-12)


### Bug Fixes

* **heartbeat:** count running predecessors when admitting runs (MON-1579) ([21ab25f](https://github.com/microvac-ai/microvac/commit/21ab25f5c2a7761074ba3b074b0f94f668086cec))


### Features

* **heartbeat:** durable secondary-run yield request outside the claim rollback (MON-1573) ([#234](https://github.com/microvac-ai/microvac/issues/234)) ([4623580](https://github.com/microvac-ai/microvac/commit/4623580299aabc65df1a84e25d8b02349ea03fb5))
* **monitors:** refuse agent CI watches outside script monitors (MON-1568) ([#232](https://github.com/microvac-ai/microvac/issues/232)) ([a859fc8](https://github.com/microvac-ai/microvac/commit/a859fc805bbef015572782c6b872c3e718f5bb2a))

# [0.2.0-rc.66](https://github.com/microvac-ai/microvac/compare/microvac-v0.2.0-rc.65...microvac-v0.2.0-rc.66) (2026-12-11)


### Bug Fixes

* **archify-executor:** confirm descendants before purge, fail-closed swap/CPU signals (MON-1560) ([#228](https://github.com/microvac-ai/microvac/issues/228)) ([d1eb622](https://github.com/microvac-ai/microvac/commit/d1eb622cabda4d89a28a4a7c17bf7451cf0d4131))

# [0.2.0-rc.65](https://github.com/microvac-ai/microvac/compare/microvac-v0.2.0-rc.64...microvac-v0.2.0-rc.65) (2026-12-11)


### Bug Fixes

* **archify-executor:** close fork-before-attach race, fail-closed cgroup reads (MON-1540) ([#222](https://github.com/microvac-ai/microvac/issues/222)) ([70f9c0b](https://github.com/microvac-ai/microvac/commit/70f9c0b8f09f8354f3580ab09bb1286578dadb68))
* **ui:** use Microvac mark for loading states ([#225](https://github.com/microvac-ai/microvac/issues/225)) ([9a09923](https://github.com/microvac-ai/microvac/commit/9a0992364f21b46b540fc4f6f50c38bbb737a699))

# [0.2.0-rc.64](https://github.com/microvac-ai/microvac/compare/microvac-v0.2.0-rc.63...microvac-v0.2.0-rc.64) (2026-12-11)


### Bug Fixes

* preserve decision choice hue when mixing neutral surfaces ([#226](https://github.com/microvac-ai/microvac/issues/226)) ([8d1bf4d](https://github.com/microvac-ai/microvac/commit/8d1bf4d336340f28a717e38c2b3dc23c202c1520))

# [0.2.0-rc.63](https://github.com/microvac-ai/microvac/compare/microvac-v0.2.0-rc.62...microvac-v0.2.0-rc.63) (2026-12-11)


### Bug Fixes

* compact inbox read actions ([cad5a42](https://github.com/microvac-ai/microvac/commit/cad5a42edc7eccfd378795ebefea909cd74b1c3c))
* distinguish scheduled checks from active task runs ([f0ff281](https://github.com/microvac-ai/microvac/commit/f0ff2810d4ee367a17287c07c873ef012199c67c))

# [0.2.0-rc.62](https://github.com/microvac-ai/microvac/compare/microvac-v0.2.0-rc.61...microvac-v0.2.0-rc.62) (2026-12-11)


### Bug Fixes

* clarify item verdict actions ([5320e3e](https://github.com/microvac-ai/microvac/commit/5320e3e61e9c4bb42d45dfece218254524d0a13c))

# [0.2.0-rc.61](https://github.com/microvac-ai/microvac/compare/microvac-v0.2.0-rc.60...microvac-v0.2.0-rc.61) (2026-12-11)


### Bug Fixes

* **archify-executor:** surface descendant-confirmation result (MON-1538) ([da52748](https://github.com/microvac-ai/microvac/commit/da527486818ade100bcab1eb0766dad7551aff47))
* **ci:** resolve vitest CLI via package.json#bin, not dist/cli.js ([0243fba](https://github.com/microvac-ai/microvac/commit/0243fbaabadab20e72430975615490411c8a7717)), closes [package.json#bin](https://github.com/package.json/issues/bin) [package.json#bin](https://github.com/package.json/issues/bin)


### Features

* **archify:** isolated executor mechanism with bounded lifecycle (MON-1538) ([2515f09](https://github.com/microvac-ai/microvac/commit/2515f09ece16ef19112732fc9905ad9174942ef6))

# [0.2.0-rc.60](https://github.com/microvac-ai/microvac/compare/microvac-v0.2.0-rc.59...microvac-v0.2.0-rc.60) (2026-12-11)


### Bug Fixes

* **hermes:** an explicit provider differing from the default profile is info, not a warning ([51c0255](https://github.com/microvac-ai/microvac/commit/51c0255b8d2ec480b47e5ae1175eeb06c8cc3f88))


### Features

* **ci:** reproducible boot smoke for the Archify target image (MON-1536) ([#213](https://github.com/microvac-ai/microvac/issues/213)) ([e6bd043](https://github.com/microvac-ai/microvac/commit/e6bd043d6df2dea03b535d4d88c6d461e443830b))
* **microvac-blocked:** badge « Project paused » sans alarme ni relance pour un projet en pause (ADR 0030) ([4645e4d](https://github.com/microvac-ai/microvac/commit/4645e4d15aca7d6e1bed8da0af2dfcad384cd44d))
* **ui:** actions Pause / Snooze / Resume et bandeau sur la page projet ([7e1da25](https://github.com/microvac-ai/microvac/commit/7e1da2568962c0c7a4be9d6fa47875de70f87c89))
* **ui:** badge de pause dans les Récents et projets en pause en bas ([77c3bbe](https://github.com/microvac-ai/microvac/commit/77c3bbecff6888e14a5ac60d537d95bbc02923fc))
* **ui:** badge Paused / Snooze et projets en pause en bas du menu ([71d344d](https://github.com/microvac-ai/microvac/commit/71d344d58a487c2b66d176999cacee000e19bc74))
* **ui:** case « Reactivate the project » à la création et à l'assignation ([26568c0](https://github.com/microvac-ai/microvac/commit/26568c0e6b1eca17d2d45b0850ee7e632cae84b6))
* **ui:** cause « bloquée par un projet en pause » sur la page Bloqués ([762cbb0](https://github.com/microvac-ai/microvac/commit/762cbb0beedec70bb84f653572dd3eb137834d28))
* **ui:** libellés i18n et état de pause manuelle de projet (ADR 0030) ([6574228](https://github.com/microvac-ai/microvac/commit/6574228d76f6f13fe3fd4888f786f2ecb33c5ea9))
* **ui:** réglages société des projets en pause ([87e3e4d](https://github.com/microvac-ai/microvac/commit/87e3e4d15b45412658318d05d98417c84dc19f22))

# [0.2.0-rc.59](https://github.com/microvac-ai/microvac/compare/microvac-v0.2.0-rc.58...microvac-v0.2.0-rc.59) (2026-12-11)


### Bug Fixes

* **decisions:** tint question panels and choices ([#214](https://github.com/microvac-ai/microvac/issues/214)) ([7281cae](https://github.com/microvac-ai/microvac/commit/7281caed8429c00de8521a9129ab9fc3478e9073))

# [0.2.0-rc.58](https://github.com/microvac-ai/microvac/compare/microvac-v0.2.0-rc.57...microvac-v0.2.0-rc.58) (2026-12-11)


### Bug Fixes

* **archify:** fail closed on snapshot purge without isolation (MON-1521) ([2b66343](https://github.com/microvac-ai/microvac/commit/2b663437f6cfcd487df5dece1640e9c14e2d8f7e)), closes [#207](https://github.com/microvac-ai/microvac/issues/207)
* **archify:** remediate snapshot lifecycle and quota findings (F2/F3/F6) ([54349d9](https://github.com/microvac-ai/microvac/commit/54349d922ee091357e488ab734c7ff91fa4b834c))
* **archify:** semgrep format-string finding + F7 filter false positives (MON-1482) ([31b16e8](https://github.com/microvac-ai/microvac/commit/31b16e8130623aae2d76a1677a2fa4fde4bfdf0f))
* **archify:** use structured logger for cleanup failure ([68d2cec](https://github.com/microvac-ai/microvac/commit/68d2cec63e104d119503ffe4b9063d22c92e49ab))
* **archify:** verify snapshot purge against a private ledger (MON-1509) ([840327b](https://github.com/microvac-ai/microvac/commit/840327b4a4fd667be752a2324b4d797fdc3c2f4f)), closes [#207](https://github.com/microvac-ai/microvac/issues/207)
* **archify:** verify snapshot purge origin before removal (MON-1507) ([15c0133](https://github.com/microvac-ai/microvac/commit/15c0133bc91f8c7a6bd6d00feb6bef8e1266a81d))


### Features

* **archify:** add bounded trusted-root snapshot helper ([ad16588](https://github.com/microvac-ai/microvac/commit/ad1658870c1eb918192eb76c3f271fddba7ddeb9))

# [0.2.0-rc.57](https://github.com/microvac-ai/microvac/compare/microvac-v0.2.0-rc.56...microvac-v0.2.0-rc.57) (2026-12-11)


### Performance Improvements

* **ci:** balance shards on durations measured in Microvac CI ([c3d3e24](https://github.com/microvac-ai/microvac/commit/c3d3e24eed8d3cfb7c8e3992000c0660718ce9ce))
* **ci:** prefer the timing reporter's wall time per file ([5cdf5ad](https://github.com/microvac-ai/microvac/commit/5cdf5ad67adc6b82531b0685d1c8faa39601b19b))
* **ci:** refresh measured durations from rc run 48709191975 ([a605ed8](https://github.com/microvac-ai/microvac/commit/a605ed8b9bd623e7b478696ce09f0004fa3eac12))

# [0.2.0-rc.56](https://github.com/microvac-ai/microvac/compare/microvac-v0.2.0-rc.55...microvac-v0.2.0-rc.56) (2026-12-11)


### Performance Improvements

* **ci:** record measured native usage test duration ([5922f8a](https://github.com/microvac-ai/microvac/commit/5922f8a371ff9b1c3a90f64c5386ee5d271d53e0))
* **test:** reuse pinned runner toolchain in usage delivery ([ac4b6fa](https://github.com/microvac-ai/microvac/commit/ac4b6fa7d026b44be92edb318afbfab12390418b))

# [0.2.0-rc.55](https://github.com/microvac-ai/microvac/compare/microvac-v0.2.0-rc.54...microvac-v0.2.0-rc.55) (2026-12-11)


### Features

* **server:** descriptor-based Archify root walk for the snapshot (MON-1500) ([#206](https://github.com/microvac-ai/microvac/issues/206)) ([29f003c](https://github.com/microvac-ai/microvac/commit/29f003c26fb34290d766478666a837436ff25710))

# [0.2.0-rc.54](https://github.com/microvac-ai/microvac/compare/microvac-v0.2.0-rc.53...microvac-v0.2.0-rc.54) (2026-12-11)


### Bug Fixes

* **server:** fail closed on Archify roots without a process boundary (MON-1497) ([#204](https://github.com/microvac-ai/microvac/issues/204)) ([e3b2d06](https://github.com/microvac-ai/microvac/commit/e3b2d062db2e6a2c253b104c62bd05c245cbe1ec))

# [0.2.0-rc.53](https://github.com/microvac-ai/microvac/compare/microvac-v0.2.0-rc.52...microvac-v0.2.0-rc.53) (2026-12-11)


### Bug Fixes

* cap agent external issue monitors (MON-1477) ([2f8bf3c](https://github.com/microvac-ai/microvac/commit/2f8bf3c97b9702e6e89ede7a1b3e9c862a01c11d))
* exclude verified suppressed repairs from execution holds ([7b7bdf9](https://github.com/microvac-ai/microvac/commit/7b7bdf960c582df429e2c38383c0143edb0b8dd4))
* **issues:** refuse checkout for a terminal agent run (MON-1495) ([b383555](https://github.com/microvac-ai/microvac/commit/b38355512dea839b7126350a6f2bed3745ad777d))
* **recovery:** bound disposition repair to one wake per unchanged state (MON-1479) ([360bff9](https://github.com/microvac-ai/microvac/commit/360bff94bf3635abedbc4854d20a082653edf2c0))
* schedule disposition recovery after daily cap reset ([#190](https://github.com/microvac-ai/microvac/issues/190)) ([4a493b3](https://github.com/microvac-ai/microvac/commit/4a493b3605251a6101ff4a62bea9baa57a1dd6ea))
* **server:** make Archify's trusted-root open non-blocking (MON-1492) ([#200](https://github.com/microvac-ai/microvac/issues/200)) ([07e7123](https://github.com/microvac-ai/microvac/commit/07e7123ce60d6a5db1f22af2171bcfb6babd197d))
* **server:** pin Archify trusted root via held fd, not path string (MON-1487) ([#195](https://github.com/microvac-ai/microvac/issues/195)) ([eb31d76](https://github.com/microvac-ai/microvac/commit/eb31d76d8c2cad26f5c47a6808aad8ad574befe2))
* **server:** shift timeoutAt with the agent monitor clamp (MON-1488) ([f812579](https://github.com/microvac-ai/microvac/commit/f812579b88ae3a5646850a3c2c8c8a6c589a5787))
* **shared:** refuse quantified alternations in probe regexes and document the semgrep exception ([96ff6c1](https://github.com/microvac-ai/microvac/commit/96ff6c106433ec34b76a0a8739bfe9f8e4e94872))


### Features

* **runner:** accept the server-checked monitor kinds in set_task_monitor and guide agents to them (MON-1478) ([aa1b1e1](https://github.com/microvac-ai/microvac/commit/aa1b1e1e355cdb5e045595ec0e992693d879c1b3))
* **server:** Archify trusted repository root mechanism (MON-1485) ([fef58bb](https://github.com/microvac-ai/microvac/commit/fef58bbe87af03f69ec2d7af91da47137570a158))
* **server:** evaluate http_content_match and github_workflow_run monitors without waking (MON-1478) ([0767485](https://github.com/microvac-ai/microvac/commit/076748565835d664e694a8bef13a1d55e9872494))
* **shared:** add http_content_match and github_workflow_run monitor kinds (MON-1478) ([10b241d](https://github.com/microvac-ai/microvac/commit/10b241db7056f47c1ec69d9436ee047369e378b3))


### Performance Improvements

* **adapter-utils:** stop repeating wake-shown bodies in the fresh session handoff (MON-1486) ([aef8406](https://github.com/microvac-ai/microvac/commit/aef8406d9544ecc4df24114f8f6d9f606895d077))
* **ci:** spread native Runner suites over shards ([79857a2](https://github.com/microvac-ai/microvac/commit/79857a27cc27b8c6b01dc88f384d0611d30292bb))
* **hermes:** carry the Paperclip execution contract once, in the system overlay (MON-1486) ([70c061d](https://github.com/microvac-ai/microvac/commit/70c061d5fb92350f83a005597ff39d11be553b56))

# [0.2.0-rc.52](https://github.com/microvac-ai/microvac/compare/microvac-v0.2.0-rc.51...microvac-v0.2.0-rc.52) (2026-12-10)


### Bug Fixes

* **ui:** MON-1410 round 9, pas de double cadre violet sur la page Décisions ([#188](https://github.com/microvac-ai/microvac/issues/188)) ([392ddf5](https://github.com/microvac-ai/microvac/commit/392ddf56e91919b046726011b798b63a58ac8462)), closes [#179](https://github.com/microvac-ai/microvac/issues/179)

# [0.2.0-rc.51](https://github.com/microvac-ai/microvac/compare/microvac-v0.2.0-rc.50...microvac-v0.2.0-rc.51) (2026-12-10)


### Bug Fixes

* **server:** offer Hermes and every agent harness when setting up built-in agents (MON-1463) ([6b83e47](https://github.com/microvac-ai/microvac/commit/6b83e47f10ecd0a1fe309629a06054bf0b9f2003))

# [0.2.0-rc.50](https://github.com/microvac-ai/microvac/compare/microvac-v0.2.0-rc.49...microvac-v0.2.0-rc.50) (2026-12-10)


### Bug Fixes

* **recovery:** wait for the daily cap reset before scheduling a disposition repair (MON-1460) ([#183](https://github.com/microvac-ai/microvac/issues/183)) ([72094bb](https://github.com/microvac-ai/microvac/commit/72094bb87673d239946433ef01acf113ae527fd9))

# [0.2.0-rc.49](https://github.com/microvac-ai/microvac/compare/microvac-v0.2.0-rc.48...microvac-v0.2.0-rc.49) (2026-12-10)


### Bug Fixes

* **db:** MON-1410 round 7, migre grill_question blue→cyan pour les companies existantes ([#182](https://github.com/microvac-ai/microvac/issues/182)) ([4cb834f](https://github.com/microvac-ai/microvac/commit/4cb834f70b506f29203418c8d412ccbdb8a15f65)), closes [#179](https://github.com/microvac-ai/microvac/issues/179)
* **run-dispatch:** revalidate dependency wake scope when a queued run starts ([#181](https://github.com/microvac-ai/microvac/issues/181)) ([43fcce5](https://github.com/microvac-ai/microvac/commit/43fcce54086053f9e2f319346f5b66599231bdb1))


### Features

* **attention:** masquer les décisions d'un projet en pause manuelle ([82154c7](https://github.com/microvac-ai/microvac/commit/82154c7869d48e1a3ff0530eea7b7cc74522ca53))
* **authz:** permission projects:pause accordée au CEO par défaut ([86ff658](https://github.com/microvac-ai/microvac/commit/86ff658014cf6da33d9d9c460c0a0e98dadc167e))
* **block-reasons:** cause « blocked by project X, paused until <date> » ([0ed5fc8](https://github.com/microvac-ai/microvac/commit/0ed5fc8bea07073c4fa816b706c313b7b90fc09d))
* **cli:** project pause, snooze, resume, reopen-request ([7f0ee4b](https://github.com/microvac-ai/microvac/commit/7f0ee4bb08f434a26ed3dec8a7a488116a31acd3))
* **db:** colonnes de pause manuelle de projet et réglages company (ADR 0030) ([8e06805](https://github.com/microvac-ai/microvac/commit/8e06805ee3b868adcb66e4492299afeac89bd5ba))
* **projects:** reopen request et « Reactivate the project » à la création/assignation (ADR 0030) ([3994fb5](https://github.com/microvac-ai/microvac/commit/3994fb5e2a8e33fad6b30139faf3f1c768b10d2e))
* **projects:** routes pause, snooze, resume et reprise des snoozes échus (ADR 0030) ([116f2e5](https://github.com/microvac-ai/microvac/commit/116f2e512f29eb3025601d72ca103bdfeb1d725a))
* **shared:** contrats pause et snooze manuels de projet (ADR 0030) ([632e385](https://github.com/microvac-ai/microvac/commit/632e385527e4bbf5b663564db7e31c4a6db91588))

# [0.2.0-rc.48](https://github.com/microvac-ai/microvac/compare/microvac-v0.2.0-rc.47...microvac-v0.2.0-rc.48) (2026-12-10)


### Bug Fixes

* **microvac-decisions-native,ui,db:** MON-1410 round 6, carte réellement teintée ([#179](https://github.com/microvac-ai/microvac/issues/179)) ([8c7fe97](https://github.com/microvac-ai/microvac/commit/8c7fe97a44426f0a0ad5abca12634caae121cf19)), closes [#169](https://github.com/microvac-ai/microvac/issues/169)

# [0.2.0-rc.47](https://github.com/microvac-ai/microvac/compare/microvac-v0.2.0-rc.46...microvac-v0.2.0-rc.47) (2026-12-10)


### Bug Fixes

* **active-run-watchdog:** record workspace_finalize on source-resolved fold ([#176](https://github.com/microvac-ai/microvac/issues/176)) ([9e45f00](https://github.com/microvac-ai/microvac/commit/9e45f00f892245c533d3a105f44ee39d3408b8f2))

# [0.2.0-rc.46](https://github.com/microvac-ai/microvac/compare/microvac-v0.2.0-rc.45...microvac-v0.2.0-rc.46) (2026-12-10)


### Bug Fixes

* **db:** default new companies to decision-type colours enabled ([#177](https://github.com/microvac-ai/microvac/issues/177)) ([03a073d](https://github.com/microvac-ai/microvac/commit/03a073d3c301ee85e9026b47a07017257672e426))

# [0.2.0-rc.45](https://github.com/microvac-ai/microvac/compare/microvac-v0.2.0-rc.44...microvac-v0.2.0-rc.45) (2026-12-10)


### Features

* **all-companies:** group Decisions by project (MON-1361 tranche 5) ([#166](https://github.com/microvac-ai/microvac/issues/166)) ([2c87645](https://github.com/microvac-ai/microvac/commit/2c87645375104360939128512836358243259b04))

# [0.2.0-rc.44](https://github.com/microvac-ai/microvac/compare/microvac-v0.2.0-rc.43...microvac-v0.2.0-rc.44) (2026-12-10)


### Features

* **hermes:** choix du modèle par agent et par mission, liste autorisée (MON-1417) ([#175](https://github.com/microvac-ai/microvac/issues/175)) ([3823ad5](https://github.com/microvac-ai/microvac/commit/3823ad592c4c1c8abd709422ff5994fa2f8bc1d4))

# [0.2.0-rc.43](https://github.com/microvac-ai/microvac/compare/microvac-v0.2.0-rc.42...microvac-v0.2.0-rc.43) (2026-12-10)


### Bug Fixes

* stop fallback polling in live watch ([#174](https://github.com/microvac-ai/microvac/issues/174)) ([b1d7c72](https://github.com/microvac-ai/microvac/commit/b1d7c72b2a825443ebed47c2b6914f05e0fb2ead)), closes [#119](https://github.com/microvac-ai/microvac/issues/119)

# [0.2.0-rc.42](https://github.com/microvac-ai/microvac/compare/microvac-v0.2.0-rc.41...microvac-v0.2.0-rc.42) (2026-12-10)


### Features

* **ui:** cartes de décision tintées (bg + pourtour) en attente (MON-1410) ([#173](https://github.com/microvac-ai/microvac/issues/173)) ([c70c599](https://github.com/microvac-ai/microvac/commit/c70c59949ac2e770ceb328f50fc0d3977d236554))

# [0.2.0-rc.41](https://github.com/microvac-ai/microvac/compare/microvac-v0.2.0-rc.40...microvac-v0.2.0-rc.41) (2026-12-09)


### Bug Fixes

* **companies:** allowlist CEO-agent schema for PATCH /:companyId (MON-1404) ([#172](https://github.com/microvac-ai/microvac/issues/172)) ([d498c62](https://github.com/microvac-ai/microvac/commit/d498c627e71bcdac06c0e56d32fafac64e2634e6))

# [0.2.0-rc.40](https://github.com/microvac-ai/microvac/compare/microvac-v0.2.0-rc.39...microvac-v0.2.0-rc.40) (2026-12-09)


### Bug Fixes

* show legacy agent run output in live watch ([#171](https://github.com/microvac-ai/microvac/issues/171)) ([ef04e12](https://github.com/microvac-ai/microvac/commit/ef04e12744c09ff8228f03b17879875cb5b3873e)), closes [#119](https://github.com/microvac-ai/microvac/issues/119)

# [0.2.0-rc.39](https://github.com/microvac-ai/microvac/compare/microvac-v0.2.0-rc.38...microvac-v0.2.0-rc.39) (2026-12-09)


### Bug Fixes

* **i18n:** uniformiser les libellés skill en français ([#170](https://github.com/microvac-ai/microvac/issues/170)) ([36239ea](https://github.com/microvac-ai/microvac/commit/36239eaeee68a28a0a2fee12ddffa888f7b993f0))

# [0.2.0-rc.38](https://github.com/microvac-ai/microvac/compare/microvac-v0.2.0-rc.37...microvac-v0.2.0-rc.38) (2026-12-09)


### Bug Fixes

* **i18n:** renommer Compétences en Skills dans l'UI FR Microvac (MON-1242) ([#167](https://github.com/microvac-ai/microvac/issues/167)) ([14145e1](https://github.com/microvac-ai/microvac/commit/14145e15482e232c88ac915224db6891557b0246))

# [0.2.0-rc.37](https://github.com/microvac-ai/microvac/compare/microvac-v0.2.0-rc.36...microvac-v0.2.0-rc.37) (2026-12-09)


### Features

* **plugins:** bundled Microvac live-watch plugin (MON-1233) ([#165](https://github.com/microvac-ai/microvac/issues/165)) ([d5bd637](https://github.com/microvac-ai/microvac/commit/d5bd6376fe424f6757de8b01d36e76b59fe7709e)), closes [#119](https://github.com/microvac-ai/microvac/issues/119)

# [0.2.0-rc.36](https://github.com/microvac-ai/microvac/compare/microvac-v0.2.0-rc.35...microvac-v0.2.0-rc.36) (2026-12-09)


### Bug Fixes

* **hermes:** reject ambiguous continuation boundaries ([37e37a6](https://github.com/microvac-ai/microvac/commit/37e37a617cc284e5daa4bf9bd71f6ae2d678dea5))

# [0.2.0-rc.35](https://github.com/microvac-ai/microvac/compare/microvac-v0.2.0-rc.34...microvac-v0.2.0-rc.35) (2026-12-08)


### Bug Fixes

* **recovery:** stop continuation wakes while a wake-on-answer question waits (MON-1365) ([f3c3e88](https://github.com/microvac-ai/microvac/commit/f3c3e882711ef1f2142d80bb794a32bdd8323bd7))
* **test:** normalize interaction timestamp for typecheck ([5eacdc5](https://github.com/microvac-ai/microvac/commit/5eacdc505fa2e71a8980dd9673716f3962f42bf4))

# [0.2.0-rc.34](https://github.com/microvac-ai/microvac/compare/microvac-v0.2.0-rc.33...microvac-v0.2.0-rc.34) (2026-12-08)


### Features

* **task-routing:** choisir le modèle selon la difficulté et le quota, sans écraser un modèle fixé (MON-1368) ([#160](https://github.com/microvac-ai/microvac/issues/160)) ([d64973b](https://github.com/microvac-ai/microvac/commit/d64973b622bdd17717d8acee10f951e878b75dbc))

# [0.2.0-rc.33](https://github.com/microvac-ai/microvac/compare/microvac-v0.2.0-rc.32...microvac-v0.2.0-rc.33) (2026-12-08)


### Features

* **all-companies:** grouper les décisions par entreprise (MON-1361) ([#156](https://github.com/microvac-ai/microvac/issues/156)) ([ac69570](https://github.com/microvac-ai/microvac/commit/ac69570c3b824104a3895b479f5b0ce1e8e006d5))
* **all-companies:** réponse inline aux décisions (MON-1361 tranche 2/4) ([#158](https://github.com/microvac-ai/microvac/issues/158)) ([23b1979](https://github.com/microvac-ai/microvac/commit/23b1979fa72f4d2dd614742e6a36c40b41c4b975)), closes [#156](https://github.com/microvac-ai/microvac/issues/156)
* **all-companies:** vue Bloqués en mode Toutes les compagnies (MON-1361 tranche 3/4) ([#159](https://github.com/microvac-ai/microvac/issues/159)) ([aa8d49c](https://github.com/microvac-ai/microvac/commit/aa8d49c447fc9c0e3f270f11fb6d5d929e0a4022))
* **hermes:** stream Hermes runs as stream-json events (ADR 0029) ([aaf3d3d](https://github.com/microvac-ai/microvac/commit/aaf3d3dd2950802a01594b812885adde042e4cd9))
* **task-chat:** compact / detailed toggle for the live transcript ([6eeed9b](https://github.com/microvac-ai/microvac/commit/6eeed9b394a8d7964270f46d53dd92c869806f78))
* **task-chat:** keep each tool call's full input on its chat item ([8d1334d](https://github.com/microvac-ai/microvac/commit/8d1334d2e8755fa0c1bcc1b5a1791a732d148a69))

# [0.2.0-rc.32](https://github.com/microvac-ai/microvac/compare/microvac-v0.2.0-rc.31...microvac-v0.2.0-rc.32) (2026-12-08)


### Features

* **dashboard:** encart périodique de résumé d'activité (MON-1346) ([#154](https://github.com/microvac-ai/microvac/issues/154)) ([f3cab57](https://github.com/microvac-ai/microvac/commit/f3cab573b46172c6667de8de3b59d8927d460045))

# [0.2.0-rc.31](https://github.com/microvac-ai/microvac/compare/microvac-v0.2.0-rc.30...microvac-v0.2.0-rc.31) (2026-12-08)


### Bug Fixes

* **adapter-hermes:** a profile shared by several companies takes its skill links back (ADR 0027) ([9056f40](https://github.com/microvac-ai/microvac/commit/9056f4080ec3df89c513821b63cdcd186c00aaa1))

# [0.2.0-rc.30](https://github.com/microvac-ai/microvac/compare/microvac-v0.2.0-rc.29...microvac-v0.2.0-rc.30) (2026-12-08)


### Bug Fixes

* **server:** transmettre les filtres de la boîte de réception aux lectures toutes companies ([7990468](https://github.com/microvac-ai/microvac/commit/7990468b629fd86965271d64045968eaa70ac48d))


### Features

* **server:** lectures toutes companies (tâches, décisions, objectifs, tableau de bord) (ADR 0026) ([1d93601](https://github.com/microvac-ai/microvac/commit/1d9360149bc9527fc9b320ae5f4e332f185b8f80))
* **task-routing:** ordre de décision, le projet d'abord puis l'agent (ADR 0025) ([e6feeeb](https://github.com/microvac-ai/microvac/commit/e6feeebc282fcdd0030629da1a577abd7fa4ee6e))
* **ui:** choix de la company à la création d'une tâche en mode toutes companies ([8a6e1e0](https://github.com/microvac-ai/microvac/commit/8a6e1e02a8a87feb9c9571f578d9c7cabd3e11a1))
* **ui:** entrée « Toutes les companies » et pages mixtes avec chip company ([18aaf40](https://github.com/microvac-ai/microvac/commit/18aaf402d3dbbc9c967fe624db3ab56dda8e70c6))
* **ui:** préfixe d'URL /ALL-COMPANIES et mémorisation du mode toutes companies (ADR 0026) ([fb5bc20](https://github.com/microvac-ai/microvac/commit/fb5bc20488a80eacd63934369f0e38db517c28aa))

# [0.2.0-rc.29](https://github.com/microvac-ai/microvac/compare/microvac-v0.2.0-rc.28...microvac-v0.2.0-rc.29) (2026-12-08)


### Bug Fixes

* **scheduling:** dispatch-while-hidden flag for system-generated issues (MON-1343) ([14a56ca](https://github.com/microvac-ai/microvac/commit/14a56ca90083204eae3d193321401002f638cbed))
* **server:** refresh issue-detail golden fixture for dispatchWhileHidden (MON-1343) ([f26a837](https://github.com/microvac-ai/microvac/commit/f26a8374fb05b7543101c601e67ebefa7b50170a)), closes [#148](https://github.com/microvac-ai/microvac/issues/148)


### Features

* **inbox:** bouton pour marquer tous les « done » comme lus (MON-1345) ([#149](https://github.com/microvac-ai/microvac/issues/149)) ([b46ade7](https://github.com/microvac-ai/microvac/commit/b46ade72424586388b648c96d41122113565a714))

# [0.2.0-rc.28](https://github.com/microvac-ai/microvac/compare/microvac-v0.2.0-rc.27...microvac-v0.2.0-rc.28) (2026-12-07)


### Features

* **microvac-ui:** refonte visuelle des cartes de décision (MON-1336) ([#147](https://github.com/microvac-ai/microvac/issues/147)) ([5e5e444](https://github.com/microvac-ai/microvac/commit/5e5e444f8b42f0753ef280a728661e5f6aecbb94))

# [0.2.0-rc.27](https://github.com/microvac-ai/microvac/compare/microvac-v0.2.0-rc.26...microvac-v0.2.0-rc.27) (2026-12-07)


### Bug Fixes

* **ui:** align thread decision card shell with Decisions tab (MON-1324) ([#146](https://github.com/microvac-ai/microvac/issues/146)) ([0e70d48](https://github.com/microvac-ai/microvac/commit/0e70d48fced37bc3ddf7290b3a5cf836347c99af))

# [0.2.0-rc.26](https://github.com/microvac-ai/microvac/compare/microvac-v0.2.0-rc.25...microvac-v0.2.0-rc.26) (2026-12-07)


### Bug Fixes

* **adapter-utils:** fence wake comment bodies as untrusted data ([1793f39](https://github.com/microvac-ai/microvac/commit/1793f39124de79be40e6dd6437efb9d672f4f585))
* **secrets:** default setScope envKey to UPPER_SNAKE name (MON-1315) ([#143](https://github.com/microvac-ai/microvac/issues/143)) ([73ac6c3](https://github.com/microvac-ai/microvac/commit/73ac6c3da87e87490be5aab24ee104c64de74b86))
* **secrets:** keep vaultUnlock null on ordinary request cards to match the stored payload type ([9b65b49](https://github.com/microvac-ai/microvac/commit/9b65b49fd589033d2a11dfde9d8b145e53e064d7))
* **secrets:** only attach vaultUnlock to unlock cards; show sealed vault as waiting on human ([8d05f6d](https://github.com/microvac-ai/microvac/commit/8d05f6d4acfac4e9d5fbea25e0a1375915dd2464))
* **ui:** badge de listing violet pour une PR mergée (MON-1306) ([#142](https://github.com/microvac-ai/microvac/issues/142)) ([470de71](https://github.com/microvac-ai/microvac/commit/470de7129e04407070f2b17a3f28fe6bfdfeeaca))
* **ui:** let the provider-default vault badge wrap on mobile ([11111ce](https://github.com/microvac-ai/microvac/commit/11111ce0f3ddb2cffd757f45173bd80f764d22e3))


### Features

* **bitwarden:** Bitwarden Password Manager provider plugin over the bw CLI ([c7185aa](https://github.com/microvac-ai/microvac/commit/c7185aa1269cbf4cd316d0f56a71ca59c96c92ff))
* **secrets:** microvac secrets migrate --to <vaultId> [--dry-run] (ADR 0023) ([8abe9ec](https://github.com/microvac-ai/microvac/commit/8abe9ecdfb464c99dc266ee13a6cc7ea772a6002))
* **secrets:** sealed vault parks runs, unlock card wakes them (ADR 0023) ([4760397](https://github.com/microvac-ai/microvac/commit/4760397531f8584a84cfd7799c86e4696e9946be))
* **secrets:** secretProviders kernel service and plugin-provided provider ids (ADR 0023) ([4e00fac](https://github.com/microvac-ai/microvac/commit/4e00fac970cfde87555765d567ec833b9f45f8ab))
* **ui:** plugin vault panel, vault unlock card and vault sealed reason (ADR 0023) ([29a2095](https://github.com/microvac-ai/microvac/commit/29a209515385a88e8547b604280a6a84c3f5cff6))

# [0.2.0-rc.25](https://github.com/microvac-ai/microvac/compare/microvac-v0.2.0-rc.24...microvac-v0.2.0-rc.25) (2026-12-07)


### Bug Fixes

* **issue-thread:** dériver le garde des cartes request_secret/plugin_card (MON-1303) ([ad25a08](https://github.com/microvac-ai/microvac/commit/ad25a08d00cae578807ad2ae7f5031efa7171d6b))

# [0.2.0-rc.24](https://github.com/microvac-ai/microvac/compare/microvac-v0.2.0-rc.23...microvac-v0.2.0-rc.24) (2026-12-07)


### Bug Fixes

* **microvac:** apply issue-defaults plugin status at the create route, not just the service fallback (MON-1276) ([#141](https://github.com/microvac-ai/microvac/issues/141)) ([ff4b587](https://github.com/microvac-ai/microvac/commit/ff4b58711bb1c8641028404bbab1244a013f29d0)), closes [#134](https://github.com/microvac-ai/microvac/issues/134)

# [0.2.0-rc.23](https://github.com/microvac-ai/microvac/compare/microvac-v0.2.0-rc.22...microvac-v0.2.0-rc.23) (2026-12-07)


### Bug Fixes

* **i18n:** translate task/inbox date-group separators (Today/Yesterday/Earlier) ([#139](https://github.com/microvac-ai/microvac/issues/139)) ([013beae](https://github.com/microvac-ai/microvac/commit/013beaea01219a7d02837ba56b9266b52ee492ad))

# [0.2.0-rc.22](https://github.com/microvac-ai/microvac/compare/microvac-v0.2.0-rc.21...microvac-v0.2.0-rc.22) (2026-12-07)


### Features

* **bottom-bar:** per-user order and hide/show for the mobile bar (MON-1202) ([#138](https://github.com/microvac-ai/microvac/issues/138)) ([263bb1e](https://github.com/microvac-ai/microvac/commit/263bb1e481e096bb1307c0dd1b3e0774b486fb41))

# [0.2.0-rc.21](https://github.com/microvac-ai/microvac/compare/microvac-v0.2.0-rc.20...microvac-v0.2.0-rc.21) (2026-12-07)


### Bug Fixes

* **i18n:** translate Dashboard activity-chart status legend (ADR 0020) ([db227cf](https://github.com/microvac-ai/microvac/commit/db227cf55205e09210bd440bff00f2580e367d06))
* **i18n:** translate remaining hardcoded status/time strings ([0418c8a](https://github.com/microvac-ai/microvac/commit/0418c8aab46382223fd735a47cdb8d7975128c43))

# [0.2.0-rc.20](https://github.com/microvac-ai/microvac/compare/microvac-v0.2.0-rc.19...microvac-v0.2.0-rc.20) (2026-12-07)


### Bug Fixes

* **microvac:** expose vocabulaire 5-tons/rail/severite dans decisions-native (MON-1238, [#136](https://github.com/microvac-ai/microvac/issues/136)) ([7fef48c](https://github.com/microvac-ai/microvac/commit/7fef48c89c99d0388886e9f7e563fc91cf9da20a))

# [0.2.0-rc.19](https://github.com/microvac-ai/microvac/compare/microvac-v0.2.0-rc.18...microvac-v0.2.0-rc.19) (2026-12-07)


### Bug Fixes

* **microvac:** cover issue-defaults status field in plugin-settings schema test (MON-1276) ([#135](https://github.com/microvac-ai/microvac/issues/135)) ([8e46c88](https://github.com/microvac-ai/microvac/commit/8e46c88f867509fb99496feb8abfb92ed1c35906))


### Features

* **microvac:** issue-defaults plugin gains a status setting (MON-1276) ([#134](https://github.com/microvac-ai/microvac/issues/134)) ([f11af94](https://github.com/microvac-ai/microvac/commit/f11af94b6d163432de23059e96f8edb83e3c3653))

# [0.2.0-rc.18](https://github.com/microvac-ai/microvac/compare/microvac-v0.2.0-rc.17...microvac-v0.2.0-rc.18) (2026-12-06)


### Bug Fixes

* **microvac:** toggle on the real Settings > Plugins page (MON-1254) ([#133](https://github.com/microvac-ai/microvac/issues/133)) ([cf5267e](https://github.com/microvac-ai/microvac/commit/cf5267eb6521278a4da0dad31a14834db0d81728)), closes [#124](https://github.com/microvac-ai/microvac/issues/124) [124/#130](https://github.com/microvac-ai/microvac/issues/130)

# [0.2.0-rc.17](https://github.com/microvac-ai/microvac/compare/microvac-v0.2.0-rc.16...microvac-v0.2.0-rc.17) (2026-12-06)


### Bug Fixes

* **sales:** let agent links reach the Sales board route (MON-1259) ([f918427](https://github.com/microvac-ai/microvac/commit/f91842734d6bdb02b588816fb80c82b5e0c240d7))


### Features

* **push:** notify a company's subscribed board users from a plugin (MON-1259) ([bedee1d](https://github.com/microvac-ai/microvac/commit/bedee1df1b4d524d90854d90b30963da9cc3bacd))
* **sales:** Gumroad, Bluesky and YouTube providers with injected fetch, mandate lifecycle (MON-1259) ([4d83a77](https://github.com/microvac-ai/microvac/commit/4d83a778c18f61d9bc59273cf625474cedb24780))
* **sales:** mandate guard, monthly quotas and UTM attribution (MON-1259) ([e92c07f](https://github.com/microvac-ai/microvac/commit/e92c07f77a8b89648ee7a82fb3d827512e7fa7cc))
* **sales:** sales desk and publication tool over the sales port (MON-1259) ([9526522](https://github.com/microvac-ai/microvac/commit/95265228d036f6e9cacf26e8d1153dcb0e6a40b3))
* **sales:** Sales page with EN/FR text and sidebar entry (MON-1259) ([f9e55d0](https://github.com/microvac-ai/microvac/commit/f9e55d0822446a6c88b6a4f3545e149ceb5fbbf4))
* **sales:** server sales port, state store and company-scoped routes (MON-1259) ([45974dc](https://github.com/microvac-ai/microvac/commit/45974dc8e1aba24d377d730c76256106e6c2ce09))

# [0.2.0-rc.16](https://github.com/microvac-ai/microvac/compare/microvac-v0.2.0-rc.15...microvac-v0.2.0-rc.16) (2026-12-06)


### Bug Fixes

* **plugins:** toggle active/inactive state in installed plugins list (MON-1254) ([#130](https://github.com/microvac-ai/microvac/issues/130)) ([eea7101](https://github.com/microvac-ai/microvac/commit/eea71014b0989875114caaad4e6048781bc305fd)), closes [#124](https://github.com/microvac-ai/microvac/issues/124)


### Features

* **projects:** résumé généré par agent Hermes (Étape 2, D023, MON-1253) ([#129](https://github.com/microvac-ai/microvac/issues/129)) ([cc4e252](https://github.com/microvac-ai/microvac/commit/cc4e2522911cb638cd0ad71263eb628a11f29331))

# [0.2.0-rc.15](https://github.com/microvac-ai/microvac/compare/microvac-v0.2.0-rc.14...microvac-v0.2.0-rc.15) (2026-12-05)


### Features

* **projects:** jalons futurs par projet (D022, MON-1252) ([#128](https://github.com/microvac-ai/microvac/issues/128)) ([46036d3](https://github.com/microvac-ai/microvac/commit/46036d34850c3cf05124ec6809cea57f0f15b9ca))

# [0.2.0-rc.14](https://github.com/microvac-ai/microvac/compare/microvac-v0.2.0-rc.13...microvac-v0.2.0-rc.14) (2026-12-05)


### Features

* **appearance:** palette de couleurs par type de décision devient un réglage de compagnie (MON-1244) ([#127](https://github.com/microvac-ai/microvac/issues/127)) ([bb97939](https://github.com/microvac-ai/microvac/commit/bb97939c0d893d11a80b96eb273a74b1253d19e6))

# [0.2.0-rc.13](https://github.com/microvac-ai/microvac/compare/microvac-v0.2.0-rc.12...microvac-v0.2.0-rc.13) (2026-12-05)


### Bug Fixes

* **i18n:** drop the unused microvac.taskModes.mode key ([f9dc198](https://github.com/microvac-ai/microvac/commit/f9dc198f06eb8ac5b9b2aa516cd94cb32dc9a7e3))
* **plugins:** allow enabling installed plugins and scope toggle pending state per row ([#124](https://github.com/microvac-ai/microvac/issues/124)) ([bed796b](https://github.com/microvac-ai/microvac/commit/bed796bb431245d1e1a4595134644e193f5518d5))
* **task-routing:** refusal instruction puts the task back to todo ([e7d63db](https://github.com/microvac-ai/microvac/commit/e7d63dbe8d05847026aa546abfe05876da1e9890))


### Features

* **decisions:** restaurer le vocabulaire 5 tons / rail 4px (MON-1238) ([81a795f](https://github.com/microvac-ai/microvac/commit/81a795fb46c267ac0ace9c9cdd0b5edb6ee398aa))
* **microvac:** issue.assignment.check and issue.wakePrompt.sections hook points ([cbce311](https://github.com/microvac-ai/microvac/commit/cbce31171a6d7b03da559a4816fdd85e071d4707))
* **task-modes:** sélecteur de mode unifié dans la création de tâche (MON-1236) ([#122](https://github.com/microvac-ai/microvac/issues/122)) ([53fd73e](https://github.com/microvac-ai/microvac/commit/53fd73eb3f2379bb2b801c5f5335d1faab2e82c6))
* **task-routing:** project-aware routing, consistency check and refusal counter in the router ([d925579](https://github.com/microvac-ai/microvac/commit/d925579fa1d0887bdc60d3d025e7a6769950c315))
* **task-routing:** read routing refusals from the activity log ([07dc4e9](https://github.com/microvac-ai/microvac/commit/07dc4e9d218325f5a1ba40967e226d019d15fef7))
* **task-routing:** reserved projects 422 and routing refusal instruction ([ee723cc](https://github.com/microvac-ai/microvac/commit/ee723cca3dac2fc4d9ae235000c96556e7419196))
* **task-routing:** reserved projects panel on the agent page (microvac.agent-settings slot) ([6f6127c](https://github.com/microvac-ai/microvac/commit/6f6127ca2c8d2ba643f4b438732e68dc31d8c10c))
* **task-routing:** reserved projects rules and project in the decider state ([a39a0f5](https://github.com/microvac-ai/microvac/commit/a39a0f55e9695a2b5fd020e4c45e0fe8dbc8a1f0))
* **task-routing:** store and expose per-agent reserved projects ([1cfa3d3](https://github.com/microvac-ai/microvac/commit/1cfa3d3a14c6d521ac8ffdcc2999cc41e009ead3))

# [0.2.0-rc.12](https://github.com/microvac-ai/microvac/compare/microvac-v0.2.0-rc.11...microvac-v0.2.0-rc.12) (2026-12-05)


### Features

* **cli:** expose heartbeat run provider-trace for troubleshooting ([f1c4fe5](https://github.com/microvac-ai/microvac/commit/f1c4fe51e34b67893da4c1e19c89c4b424266228))

# [0.2.0-rc.11](https://github.com/microvac-ai/microvac/compare/microvac-v0.2.0-rc.10...microvac-v0.2.0-rc.11) (2026-12-05)


### Bug Fixes

* **server:** keep offering the newest downloadable version while a newer one waits ([#120](https://github.com/microvac-ai/microvac/issues/120)) ([c6bef97](https://github.com/microvac-ai/microvac/commit/c6bef979cbad58f78455aed0ac29090a785d3a86))

# [0.2.0-rc.10](https://github.com/microvac-ai/microvac/compare/microvac-v0.2.0-rc.9...microvac-v0.2.0-rc.10) (2026-12-05)


### Features

* **plugins:** plugin de suivi live d'une tâche agent (MON-1233) ([#119](https://github.com/microvac-ai/microvac/issues/119)) ([81c0b34](https://github.com/microvac-ai/microvac/commit/81c0b3478dfd4916e8d51b337f62419d6474c3e7))

# [0.2.0-rc.9](https://github.com/microvac-ai/microvac/compare/microvac-v0.2.0-rc.8...microvac-v0.2.0-rc.9) (2026-12-05)


### Features

* **microvac-plugins:** list bundled-but-not-enabled plugins in Installed (MON-1227) ([908195b](https://github.com/microvac-ai/microvac/commit/908195bb42a1c5bfa359530cbe633bdc9183b255))

# [0.2.0-rc.8](https://github.com/microvac-ai/microvac/compare/microvac-v0.2.0-rc.7...microvac-v0.2.0-rc.8) (2026-12-05)


### Features

* **question-form:** Shift+Enter valide la carte de questions (MON-1226) ([8421d98](https://github.com/microvac-ai/microvac/commit/8421d98edcd863603369b1a36570d72eec7e27f6))

# [0.2.0-rc.7](https://github.com/microvac-ai/microvac/compare/microvac-v0.2.0-rc.6...microvac-v0.2.0-rc.7) (2026-12-05)


### Features

* **pr-ci-monitor:** check CI with the company's GitHub connection first ([5b19bc2](https://github.com/microvac-ai/microvac/commit/5b19bc2639abf20e7912b1dd710b4eef5326f57f))

# [0.2.0-rc.6](https://github.com/microvac-ai/microvac/compare/microvac-v0.2.0-rc.5...microvac-v0.2.0-rc.6) (2026-12-05)


### Features

* **adapter-hermes:** add the microvac agent skill ([deae600](https://github.com/microvac-ai/microvac/commit/deae6007c6bbf48c375db6a12ad2be0a8e1e47fb))
* **adapter-hermes:** link the microvac skill instead of the paperclip skill ([1416694](https://github.com/microvac-ai/microvac/commit/1416694c537fe9b5bbba34fb50b067c3589cbc21))
* **adapter-hermes:** teach agents the microvac CLI instead of curl ([bf92b30](https://github.com/microvac-ai/microvac/commit/bf92b30875b5395e6e4794135b4a2c296c479dd5))
* **cli:** accept stdin for issue document:put --body-file - ([89e5713](https://github.com/microvac-ai/microvac/commit/89e57137e5d036be801cf90d03c1e6365ecfab98))
* **cli:** add issue monitor-pr command ([bb2c279](https://github.com/microvac-ai/microvac/commit/bb2c279eceedd167cfed6ae6ee0d38fba2adf735))
* **cli:** declare the microvac bin with paperclipai as alias ([327398c](https://github.com/microvac-ai/microvac/commit/327398ca72bb31041641c53b5e72a55515f22c5a))
* **cli:** read issue comment text from a file or stdin ([5bb01b2](https://github.com/microvac-ai/microvac/commit/5bb01b2172db55484e9536e096762ba83de04752))
* **cli:** set blockers and interaction payloads without inline JSON ([cf1f9ea](https://github.com/microvac-ai/microvac/commit/cf1f9eae067e7dc1f4219198cb4898af8916341c))
* **heartbeat:** add the recent runs section to the task markdown of every wake ([d591fd1](https://github.com/microvac-ai/microvac/commit/d591fd1ef8898bff2e4989c6843a4f28ee60b46b))
* **recent-runs:** load a task's last runs, agent comments and PRs, company-scoped ([fc4d031](https://github.com/microvac-ai/microvac/commit/fc4d03105db9026d10b8bcc1659c53011d75dd5b))
* **recent-runs:** render a task's last runs and linked PRs for the wake prompt ([d03f186](https://github.com/microvac-ai/microvac/commit/d03f18612b6a26855c225215541b5f6ab5ca01e0))
* **server:** check PR CI before waking a github_pr_checks monitor ([acd3405](https://github.com/microvac-ai/microvac/commit/acd3405dfd2e280f11587b9960527f9c6d35fc6a))
* **server:** classify GitHub pull request CI with an injectable fetch ([807e1b7](https://github.com/microvac-ai/microvac/commit/807e1b7787a0f9e431496fc80bbd1522d5ff5867))
* **server:** decide reschedule or wake for PR CI monitors ([4611652](https://github.com/microvac-ai/microvac/commit/46116528317744be172052b1d5dae27f37c317ce))
* **shared:** add github_pr_checks monitor kind and PR URL parser ([1993bcb](https://github.com/microvac-ai/microvac/commit/1993bcbf24ebb9f103180876cf2192557502faca))


### Reverts

* **skills:** keep the upstream paperclip skill untouched ([27b133d](https://github.com/microvac-ai/microvac/commit/27b133d758e84f5f7619db6bd1471d94f14d6670)), closes [#112](https://github.com/microvac-ai/microvac/issues/112)

# [0.2.0-rc.5](https://github.com/microvac-ai/microvac/compare/microvac-v0.2.0-rc.4...microvac-v0.2.0-rc.5) (2026-12-05)


### Bug Fixes

* **dev:** pnpm verify compares against origin/rc by default ([e7a70c2](https://github.com/microvac-ai/microvac/commit/e7a70c2c7c5314236043b1ceb4db4e117560b718))
* **i18n:** keep issue-execution-policy untranslated, the server imports it ([2944e34](https://github.com/microvac-ai/microvac/commit/2944e34c53b21c48a8d411b384f72cff36ea7f3d))
* **i18n:** keep the Plugins settings labels literal for the connector relabel guard; follow the replay mask test ([50e0d2b](https://github.com/microvac-ai/microvac/commit/50e0d2bd3fb3a459b2e111cf475bc9babb110da7))
* **i18n:** literal keys for the Paperclip runner session line so the key guard sees them ([5c938fa](https://github.com/microvac-ai/microvac/commit/5c938fa2975751caf7597d9320281fca0ace1f8b))
* **ui:** literal i18n keys for Paperclip runner session events ([ef7e11c](https://github.com/microvac-ai/microvac/commit/ef7e11c9d7b7c8b18c972b608e49e4d2bdef3963))
* **ui:** say why a client plugin failed to activate ([87098e0](https://github.com/microvac-ai/microvac/commit/87098e0575f4603fac76063bdcce60e38f26fe3f))


### Features

* **cli:** refuse an update whose [@microvac](https://github.com/microvac) packages are not on npm yet ([7675cb8](https://github.com/microvac-ai/microvac/commit/7675cb8554f02a0b4b2385b4b5664662508514de))
* **dev:** fail fast on a Node older than engines.node ([06c0b81](https://github.com/microvac-ai/microvac/commit/06c0b8122465d00682957c8f6212ad09f86244fd))
* **i18n:** remaining components and pages in English and French (ADR 0020) ([0fb9b80](https://github.com/microvac-ai/microvac/commit/0fb9b8013e140d3a384994e5986743f4675296f8))
* **i18n:** routines, coordinator, skills, tools, apps and secrets leftovers in English and French (ADR 0020) ([c8e5483](https://github.com/microvac-ai/microvac/commit/c8e5483c76bb0a0175cabfb76bc20451c48429d8))
* **i18n:** translate leftover apps, connections and adapter strings (ADR 0020) ([9345e61](https://github.com/microvac-ai/microvac/commit/9345e61db489d5ca5bf50a6ff3cab334f8afd372))
* **i18n:** translate leftover lib, hooks, api and context strings (ADR 0020) ([b1a1d7b](https://github.com/microvac-ai/microvac/commit/b1a1d7bf89f4bbf956f4044dd40ac3035e8f2268))
* **i18n:** translate leftover task and chat strings (ADR 0020) ([03447e9](https://github.com/microvac-ai/microvac/commit/03447e9c7ba1f1914439abb657b266f8684784fe))

# [0.2.0-rc.4](https://github.com/microvac-ai/microvac/compare/microvac-v0.2.0-rc.3...microvac-v0.2.0-rc.4) (2026-12-05)


### Features

* **i18n:** activity verbs, audit sections and blocked reasons in English and French (ADR 0020) ([c5e0510](https://github.com/microvac-ai/microvac/commit/c5e05105e78ac75acc4a2ede3054793cbe9d1285))
* **i18n:** connectors, gateways, AI connections and app reviews in English and French (ADR 0020) ([f1b8dac](https://github.com/microvac-ai/microvac/commit/f1b8dac7208c27486800fb933034a8aeba440c98))
* **i18n:** Inbox and Activity in English and French (ADR 0020) ([756aba7](https://github.com/microvac-ai/microvac/commit/756aba783ef6a3cde4d69b9d486cb10ab5bc7f6f))
* **i18n:** projects, routines, goals and workspaces in English and French (ADR 0020) ([a89c27b](https://github.com/microvac-ai/microvac/commit/a89c27b8dae00f13ef0a1e7d30e229faec098e32))
* **i18n:** settings, secrets, costs, access and onboarding in English and French (ADR 0020) ([aa2a2f2](https://github.com/microvac-ai/microvac/commit/aa2a2f26a6a54e31c680e95c0842035335bcfcd1))
* **i18n:** skills, Skill Studio, sources and team catalog in English and French (ADR 0020) ([beef9b9](https://github.com/microvac-ai/microvac/commit/beef9b911354daec15b6a6d1ff59a048a7486ff9))
* **i18n:** task chat, agent chats and chat connectors in English and French (ADR 0020) ([f531a97](https://github.com/microvac-ai/microvac/commit/f531a975154a28d363a32f72839ffecd8425343c))
* **i18n:** tasks, task detail and task chat in English and French (ADR 0020) ([d691266](https://github.com/microvac-ai/microvac/commit/d691266aa9bdfeccdde328a5d4b8f1d6e806e2e4))
* **i18n:** translate the upstream agents area (ADR 0020) ([9549aa5](https://github.com/microvac-ai/microvac/commit/9549aa590b2a775a1b6fffb11c08443ac2a403f1))
* **i18n:** translate the upstream shell area (ADR 0020) ([6cfb025](https://github.com/microvac-ai/microvac/commit/6cfb025440ba56d36cb25f2df262e883220948b8))
* **i18n:** upstream page text lives in its own English and French namespace (ADR 0020) ([8f16e40](https://github.com/microvac-ai/microvac/commit/8f16e405af25fdbb7ea78b423c257cbce7d347e7))
* **ui:** upstream pages follow a language change (ADR 0020) ([f830c3a](https://github.com/microvac-ai/microvac/commit/f830c3aaa43de0a9ab28f8fe6e22b13a15c0e536))

# [0.2.0-rc.3](https://github.com/microvac-ai/microvac/compare/microvac-v0.2.0-rc.2...microvac-v0.2.0-rc.3) (2026-12-05)


### Bug Fixes

* **i18n:** profile parses without a locale and the page language follows the UI (MON-1208) ([4e6ec7c](https://github.com/microvac-ai/microvac/commit/4e6ec7c1830644a045e6dc6b4febf828b9ac2565))


### Features

* **blocked:** Blocked page in English and French (MON-1208) ([9047bea](https://github.com/microvac-ai/microvac/commit/9047beaf629b274cd61d697bfaa72eca6414dba5))
* **decisions:** Decisions page in English and French (MON-1208) ([88f6e49](https://github.com/microvac-ai/microvac/commit/88f6e49b7f4014fd1455585398b0277371d1ed4f))
* **i18n:** account language setting, browser default and key guard (MON-1208) ([b646a1e](https://github.com/microvac-ai/microvac/commit/b646a1ec470689baa1d0cc55152c56f8bc1cb722))
* **i18n:** translate Microvac plugin settings, cards and banners (MON-1208) ([0580dfd](https://github.com/microvac-ai/microvac/commit/0580dfdd53b46a863d48d72cea0f0e2281291cb8))
* **i18n:** translate secret requests, secret scope and core updates (MON-1208) ([ec7c901](https://github.com/microvac-ai/microvac/commit/ec7c901780e750276a65fd44083fa93522e721b3))
* **openui-cards:** card controls in English and French (MON-1208) ([54a28ab](https://github.com/microvac-ai/microvac/commit/54a28abbeee23a850f11839a613f74f257080ad0))
* **task-modes:** plugin modes carry translated labels (MON-1208) ([407e1ba](https://github.com/microvac-ai/microvac/commit/407e1ba3161abe4fe0d3c686bf0c784a755ec6e4))
* **task-routing:** task routing settings in English and French (MON-1208) ([52b0155](https://github.com/microvac-ai/microvac/commit/52b015552eb42d5e831aec64191749b6c25b3c6f))
* **ui:** Microvac UI 1.5 lets client plugins ship their own translations (MON-1208) ([68c17b3](https://github.com/microvac-ai/microvac/commit/68c17b32bb04eba76a8c8e811cb6d217ed992d66))
* **ui:** navigation and bottom bar labels can follow the UI language (MON-1208) ([f77940b](https://github.com/microvac-ai/microvac/commit/f77940b2076a987ec9e9f452e2937796a39e7fd1))
* **ui:** Needs You categories and effort levels in English and French (MON-1208) ([cdebde9](https://github.com/microvac-ai/microvac/commit/cdebde9253b8c2b47f5790251776b11e7186022e))
* **wayfinder:** Wayfinder modes and Map in English and French (MON-1208) ([9b6e386](https://github.com/microvac-ai/microvac/commit/9b6e3863cf6c122b5d23fdd2cf2dfa82773c3977))

# [0.2.0-rc.2](https://github.com/microvac-ai/microvac/compare/microvac-v0.2.0-rc.1...microvac-v0.2.0-rc.2) (2026-12-04)


### Bug Fixes

* **server:** secret request expiry uses a saved deadline queue (MON-1207) ([04e056d](https://github.com/microvac-ai/microvac/commit/04e056da2a2e213e6cd358f5a84588f9163181d2))


### Features

* **db:** microvac_secret_scopes table for secret request scopes (MON-1207) ([d0e2f90](https://github.com/microvac-ai/microvac/commit/d0e2f90a3195885f0b42fdb3d5dce36882cabf54))
* **server:** secret requests fill the vault from a masked card (MON-1207) ([ab14f42](https://github.com/microvac-ai/microvac/commit/ab14f427537d00180cbf6febca49ba2dd07c791d))
* **shared:** secret request contract (MON-1207) ([e249d50](https://github.com/microvac-ai/microvac/commit/e249d5081f0638e2ec5b6cb882cb3e2d4d2ac479))
* **skills:** request-secret skill for agents (MON-1207) ([58bd92e](https://github.com/microvac-ai/microvac/commit/58bd92e8e5131499b01c7e70c8325fe05e7fc073))
* **ui:** secret request card and secret scope on the Secrets page (MON-1207) ([de655a7](https://github.com/microvac-ai/microvac/commit/de655a76bf295cc3e3fdd5d96870ab92cc62404a))
* **ui:** secret request receipt, key icon and scope hint (MON-1207) ([dc9dabe](https://github.com/microvac-ai/microvac/commit/dc9dabee3225da808333682ba9ab8f5602a37013))

# [0.2.0-rc.1](https://github.com/microvac-ai/microvac/compare/microvac-v0.1.1...microvac-v0.2.0-rc.1) (2026-12-04)


### Bug Fixes

* **microvac:** resolveBaseMode leaves non-plugin values unchanged so upstream checks keep their meaning (MON-1206) ([8e53407](https://github.com/microvac-ai/microvac/commit/8e534073a4992eec555996dec72a4ccdbf38f34e))
* **sidebar:** point share feedback link to GitHub issues (MON-1196) ([#79](https://github.com/microvac-ai/microvac/issues/79)) ([3d0f657](https://github.com/microvac-ai/microvac/commit/3d0f6576cc13d2b32136b16ea683ef7ffeb256e0))
* **ui:** give kernel slot occupants the page contexts around their outlet ([48dda69](https://github.com/microvac-ai/microvac/commit/48dda69405c1476eccd96697882c8a221813bd36))
* **ui:** render images in answered question-card responses ([#84](https://github.com/microvac-ai/microvac/issues/84)) ([f5418c9](https://github.com/microvac-ai/microvac/commit/f5418c9b09a24d1ddffa9e09de7aa9e98e3cb8fc)), closes [#79](https://github.com/microvac-ai/microvac/issues/79) [#80](https://github.com/microvac-ai/microvac/issues/80) [#82](https://github.com/microvac-ai/microvac/issues/82)


### Features

* **decisions:** harmoniser le design des cartes Décisions avec les cartes de questions ([#87](https://github.com/microvac-ai/microvac/issues/87)) ([da7ef4d](https://github.com/microvac-ai/microvac/commit/da7ef4dd86ef4ffc07a8b38d8125aea2315e4e5b))
* **microvac:** bundled Wayfinder plugin with task modes and child assignment, off by default (MON-1206) ([c12cd69](https://github.com/microvac-ai/microvac/commit/c12cd695662b26fc5d2c211d18ea32951191a737))
* **microvac:** group the Blocked page by root cause (MON-1195) ([#80](https://github.com/microvac-ai/microvac/issues/80)) ([c3051c2](https://github.com/microvac-ai/microvac/commit/c3051c250d652fe4742279defc66db68b064d8ae))
* **microvac:** Wayfinder Map tab, client face of the plugin (MON-1206) ([fbbb1bb](https://github.com/microvac-ai/microvac/commit/fbbb1bbaa1a135e7de31bbbd5f20b93f28b46ab5))
* **server:** attach a task mode's skill to every run of the task (MON-1206) ([f98abab](https://github.com/microvac-ai/microvac/commit/f98ababe801b3172e3512ee3e2c7adcad365dc72))
* **server:** list the task modes a company can use (MON-1206) ([192c1d6](https://github.com/microvac-ai/microvac/commit/192c1d61f68f0cf38c2e91bd40486f9cef26f58e))
* **server:** resolve plugin task modes to their base at ~25 upstream call sites (MON-1206) ([d0785db](https://github.com/microvac-ai/microvac/commit/d0785db1a8f8be4de26a9274e7a7d6eb52e01f3b))
* **server:** task mode hooks for prompt, run liveness, plan review and run end (MON-1206) ([3ba3f6d](https://github.com/microvac-ai/microvac/commit/3ba3f6de0ab0e0967b32b205e1192f81ac0831bb))
* **server:** task mode registry, base-mode resolution in upstream checks, 422 on unavailable modes (MON-1206) ([fbe5c1f](https://github.com/microvac-ai/microvac/commit/fbe5c1f0750cb8a78a681f83c7e4aef0347f41da))
* **shared:** task mode ids, base-mode resolver and open workMode validation (MON-1206) ([dc46ac8](https://github.com/microvac-ai/microvac/commit/dc46ac82a61b1bd4bbac084c9033071cc8976bee))
* **sidebar:** hide menu entries and drag-reorder in place (MON-1197) ([#82](https://github.com/microvac-ai/microvac/issues/82)) ([1c3aed9](https://github.com/microvac-ai/microvac/commit/1c3aed92a7ad564572a8f6d088a561e8343ce41f))
* **ui:** offer the task mode tab in the task side panel (MON-1206) ([628210b](https://github.com/microvac-ai/microvac/commit/628210b6668ce649f5864a27dd9e27b0edd05fe5))
* **ui:** plugin task mode picker in the new-task dialog and mode badges (MON-1206) ([1c0f137](https://github.com/microvac-ai/microvac/commit/1c0f137cc2ecadd81580f39cd9f0ce10f53790db))
* **ui:** task mode tab hook point on the task page (MON-1206) ([0662705](https://github.com/microvac-ai/microvac/commit/06627059609d5bca33fcb77a47faf9bfd006fc33))

## [0.1.1](https://github.com/microvac-ai/microvac/compare/microvac-v0.1.0...microvac-v0.1.1) (2026-12-04)


### Bug Fixes

* **hermes-adapter:** route oversized prompts via --query-file (MON-1188) ([#78](https://github.com/microvac-ai/microvac/issues/78)) ([dc7eb59](https://github.com/microvac-ai/microvac/commit/dc7eb596c25515917e6113cdaa38ae1b7ce3dee2))

# [0.1.0](https://github.com/microvac-ai/microvac/compare/microvac-v0.0.0...microvac-v0.1.0) (2026-12-04)


### Bug Fixes

* **adapter-utils:** export the run settings catalog type ([3b984a9](https://github.com/microvac-ai/microvac/commit/3b984a9747a27cb88275eefe7c1bb5b783ec7b2f))
* **ci:** build the workspace packages tests import before the shards run ([b5d0e90](https://github.com/microvac-ai/microvac/commit/b5d0e9005ad314dff6f1f9c240d77e313595c46f))
* **ci:** keep release notes out of the release commit message ([8a7b575](https://github.com/microvac-ai/microvac/commit/8a7b57554091b8455d9d5daf8ccecec9e95d6e27))
* **ci:** plan CI tests per event and balance them across shards by duration ([cee6047](https://github.com/microvac-ai/microvac/commit/cee604762d1eaf94a62e26b491a9f0e26fe719fc))
* **ci:** prebuild the Runner with its pinned toolchain and every binary the suites use ([e6a6421](https://github.com/microvac-ai/microvac/commit/e6a64214b7d577bf132e1fe8935eb1e4627df5f4))
* **ci:** retry a failed test once under the loaded parallel runner, as upstream PR CI does ([2a0f5d6](https://github.com/microvac-ai/microvac/commit/2a0f5d6eb3d53e1d9a6ce601d91fc7b23799846a))
* **ci:** run 16 duration-balanced test shards selected per event ([3045723](https://github.com/microvac-ai/microvac/commit/3045723c27d120e3afdb56d89d5d246d2cc06a48))
* **ci:** run native Runner suites together on one shard after one cargo build ([56513f0](https://github.com/microvac-ai/microvac/commit/56513f0f392a4fc172586e62191ae107d6f9f244))
* **ci:** run the full suite on current Node 24 and skip tests that need removed infrastructure ([85cb2c1](https://github.com/microvac-ai/microvac/commit/85cb2c14927952360aa48a07a8ab166be9be596a))
* **ci:** shard the related tests over eight runners ([f277cf0](https://github.com/microvac-ai/microvac/commit/f277cf0735935e01340612d3435541c9ceeaf88b)), closes [#2](https://github.com/microvac-ai/microvac/issues/2)
* **ci:** share one test PostgreSQL server only when the upstream wrapper is available ([257221f](https://github.com/microvac-ai/microvac/commit/257221f81f73fd5cb350cae58874dcd83a220286))
* **cli:** keep agent runs alive across a Microvac service restart ([8827f71](https://github.com/microvac-ai/microvac/commit/8827f71639a11a64d3003923a0fd7c8b4f43f800))
* **heartbeat:** reconnect adopted runs' output after a hot restart (MON-1175) ([336561f](https://github.com/microvac-ai/microvac/commit/336561f6bb9d3864f84c3ba2eee28e3addc045d6))
* **heartbeat:** reconnect adopted runs' output after a hot restart (MON-1175) ([#74](https://github.com/microvac-ai/microvac/issues/74)) ([f28cfa6](https://github.com/microvac-ai/microvac/commit/f28cfa6db2132d21aaa60257a71b8206dbfc51ed)), closes [#26](https://github.com/microvac-ai/microvac/issues/26) [#54](https://github.com/microvac-ai/microvac/issues/54) [#55](https://github.com/microvac-ai/microvac/issues/55) [#56](https://github.com/microvac-ai/microvac/issues/56) [#60](https://github.com/microvac-ai/microvac/issues/60) [#61](https://github.com/microvac-ai/microvac/issues/61)
* **heartbeat:** type the Hermes profile key over an aliased agents table ([64334e7](https://github.com/microvac-ai/microvac/commit/64334e7def69b89374d105b16e0a0b91db0b4472))
* **microvac:** accept the server published as @microvac/server ([b973ea4](https://github.com/microvac-ai/microvac/commit/b973ea438d228359c4b07cd55ca8e58919f3418e))
* **microvac:** apply answered confirmations on activity events instead of a startup timer ([617ef5f](https://github.com/microvac-ai/microvac/commit/617ef5ffe568323b87bcd2855a9f303748208084))
* **microvac:** Blocked in the coordinator sidebar, with a company-prefixed link ([1a49ac5](https://github.com/microvac-ai/microvac/commit/1a49ac50938dd1335cbf78800d3bfcbfa0ec15a7))
* **microvac:** fold a long question so the answer controls stay in view ([8a25fe3](https://github.com/microvac-ai/microvac/commit/8a25fe3d72aae2429734b3d01f2fd5c0da7b12ea))
* **microvac:** give the task routing settings panel its list slot id ([febc36a](https://github.com/microvac-ai/microvac/commit/febc36a338b5ef0eea2cc1531a4567c892972b88))
* **microvac:** keep an idle server quiet with task routing ([fabe7d6](https://github.com/microvac-ai/microvac/commit/fabe7d61aaf1a98946e0df8b2928fd7e387c4da0))
* **microvac:** know the Blocked board route on the server ([b599b25](https://github.com/microvac-ai/microvac/commit/b599b2502cfa266db1c1bfbe4d37a2eb3f42c9ef)), closes [#26](https://github.com/microvac-ai/microvac/issues/26)
* **microvac:** list microvac.yml entries in file order, all-digit ids included ([b162b2c](https://github.com/microvac-ai/microvac/commit/b162b2c3fa7f0c22632c77ac3fcb4e47677676e0))
* **microvac:** log page plugin failures with a constant format ([6456465](https://github.com/microvac-ai/microvac/commit/645646532603466df9f386c4b39b9d6db53a641b))
* **microvac:** match user-facing text without building regexes at runtime ([25ea383](https://github.com/microvac-ai/microvac/commit/25ea3838adbd482a92f3fff0557a907cdc072403))
* **microvac:** publish [@microvac-named](https://github.com/microvac-named) workspace packages under their own name ([c3d974c](https://github.com/microvac-ai/microvac/commit/c3d974c6347a55913bee13053da6e74f978f6530))
* **microvac:** publish the bundled [@microvac](https://github.com/microvac) plugins the server depends on ([5e7b5fa](https://github.com/microvac-ai/microvac/commit/5e7b5faf565979a55027b7823f00983997630935))
* **microvac:** read the settings slot owner props where the renderer puts them ([6bf48f8](https://github.com/microvac-ai/microvac/commit/6bf48f8605f6b16e44b05ceff93389ea8d85aa9d))
* **microvac:** rebuild the task routing client bundle ([3dd7b0e](https://github.com/microvac-ai/microvac/commit/3dd7b0e6d529060976e2cbf719060c41942e52d0)), closes [#64](https://github.com/microvac-ai/microvac/issues/64)
* **microvac:** rebuild the task routing client bundle with its slot id ([4dd01f0](https://github.com/microvac-ai/microvac/commit/4dd01f05f24b3d58dd6580df969ac5081370aa51))
* **microvac:** refuse config paths that reach an object prototype ([c89e53e](https://github.com/microvac-ai/microvac/commit/c89e53e57f2d6e69f124f869f4b47588ac58b22b))
* **microvac:** show the update log as the terminal shows it ([32d2eef](https://github.com/microvac-ai/microvac/commit/32d2eef258e70b0b18f671fcdcbafecb02c19ec9))
* **microvac:** start the compatibility crawl from a marketplace search, never on an idle server ([fcd8b4b](https://github.com/microvac-ai/microvac/commit/fcd8b4beeb255aa4fc8e40adb54e550d046d02d9))
* **microvac:** type the task routing port for declaration emit ([bf1065d](https://github.com/microvac-ai/microvac/commit/bf1065d96d2be15607e63fef56ed5f944edad7fb))
* **runner:** install Copilot assets from an npm install under a 002 umask ([cd4ce8d](https://github.com/microvac-ai/microvac/commit/cd4ce8d21224394530bd998bace0f7727fd385dd))
* **server:** keep an idle server quiet with push notifications ([b42c6e0](https://github.com/microvac-ai/microvac/commit/b42c6e0fc7a35a8ca85eee43e8706de085bf80b0))
* **server:** keep Cordis plugin configs out of HTTP logs ([ce26d61](https://github.com/microvac-ai/microvac/commit/ce26d611fd59b9b5a57bd7cd92c3fa5e2236f737))
* **server:** link the release notes when GitHub does not answer ([8269786](https://github.com/microvac-ai/microvac/commit/82697867360a05aaf7862d28796cc4694076927d))
* **server:** offer a newer stable release on the beta channel ([97f204d](https://github.com/microvac-ai/microvac/commit/97f204d2bfc021036db9f076fad5ccfc57b4c7c5))
* **server:** serialize injected script sources as URLs instead of escaping them by hand ([f67eaff](https://github.com/microvac-ai/microvac/commit/f67eaff5e5532e61e538f07918582fdb6012899d))
* **shared:** keep the plugin card result and payload assignable to the interaction unions ([3567c27](https://github.com/microvac-ai/microvac/commit/3567c271c4e70aa911930347611bba054e805f6e))
* **typecheck:** cap TypeScript 7 checkers at 2 in the base tsconfig ([bf1c691](https://github.com/microvac-ai/microvac/commit/bf1c691f8cc893c32343847520291ae792f13081))
* **ui:** badge rouge pour le compteur de tâches bloquées (MON-1147) ([7b62c01](https://github.com/microvac-ai/microvac/commit/7b62c01b7953d49e407311836f3a83456a2040ff))
* **ui:** bring the MON-1142 decision card fix from main into rc ([ef35151](https://github.com/microvac-ai/microvac/commit/ef3515113471d6a91b9534d4a5cccf946971de54)), closes [#52](https://github.com/microvac-ai/microvac/issues/52)
* **ui:** Cmd/Ctrl+Enter submits a question card from anywhere (MON-1162) ([#62](https://github.com/microvac-ai/microvac/issues/62)) ([d43cf06](https://github.com/microvac-ai/microvac/commit/d43cf06699afda3e75227cdbf6a2ec3e687ca5ef))
* **ui:** couleur des boutons de décision + liens cross-issue cliquables (MON-1142) ([#52](https://github.com/microvac-ai/microvac/issues/52)) ([ba6050b](https://github.com/microvac-ai/microvac/commit/ba6050b2cb4be65ec1420c09f117a22aadabe793)), closes [#26](https://github.com/microvac-ai/microvac/issues/26)
* **ui:** declare Microvac slots before client plugins register into them ([e0867eb](https://github.com/microvac-ai/microvac/commit/e0867eb822ad69c4170760f2fa6aa011c2ac15fd))
* **ui:** hide the Update button while an update runs ([9b9f94f](https://github.com/microvac-ai/microvac/commit/9b9f94ff349d12572bb48dbda57a0a9256640038))
* **ui:** load client plugin bundles from the site root on deep routes ([96169ef](https://github.com/microvac-ai/microvac/commit/96169efaf020a3d6f08e1390af606480e9c32fd9))
* **ui:** log hook handler failures with a constant message ([78b0edd](https://github.com/microvac-ai/microvac/commit/78b0eddb10211e210f4c0d1580e48bf6080482ca))
* **ui:** never serve client plugin bundles from the service worker cache ([9837226](https://github.com/microvac-ai/microvac/commit/9837226f578d00f02ee92339fc3d69defdd36551))
* **ui:** restaurer le point d'indicateur non-lu dans l'Inbox (MON-1153) ([#54](https://github.com/microvac-ai/microvac/issues/54)) ([ed06176](https://github.com/microvac-ai/microvac/commit/ed061766ce7038a315017604d918de68d066eb07))


### Features

* **adapters:** let an adapter declare its run settings catalog, starting with Hermes ([fc1eb85](https://github.com/microvac-ai/microvac/commit/fc1eb8528dc04215da2c2a6125bd4353f34b480a))
* add the issue-defaults plugin, which starts new issues unassigned ([2b49ac2](https://github.com/microvac-ai/microvac/commit/2b49ac286435d305e556d0de4fcdc46a13861d21))
* apply the default assignee hook and render the shell for signed-in users as the owner ([adc2355](https://github.com/microvac-ai/microvac/commit/adc2355de9a679637c9ef7661ab8b1e39761a346))
* **blocked:** choisir le tri de la page Blocked (par type ou chronologique) ([ad73fb2](https://github.com/microvac-ai/microvac/commit/ad73fb2a7aed1093169a0b464fdb1d1acc9f9035))
* **blocked:** distinguish stuck tasks from merely waiting ones ([c1da935](https://github.com/microvac-ai/microvac/commit/c1da935d525337305e724fcc11fca23bb34a6311))
* **cli:** restore a version with its pre-update backup and force adoption ([aeb263c](https://github.com/microvac-ai/microvac/commit/aeb263c9097c87fd34786a19aabdc3a5884e3dd5))
* **cli:** set the update channel and install an exact version on a channel ([91c6714](https://github.com/microvac-ai/microvac/commit/91c6714d34dceabf3ff08ba678949fb67705ab40))
* **decisions-native:** draw plugin cards through the card body registry ([393b6c8](https://github.com/microvac-ai/microvac/commit/393b6c8d9accf1414d93f85b67d933e9a6dfbd38))
* **heartbeat:** runs wait for an instance slot or a shared Hermes profile inside Microvac (MON-1176) ([b6781fb](https://github.com/microvac-ai/microvac/commit/b6781fb941997ab15b81b87f359ecccd4b8320a4))
* **hermes:** expose the adapter package as a Cordis plugin ([4b44196](https://github.com/microvac-ai/microvac/commit/4b44196813a104d8ae660166f395687fc48939a0))
* **hermes:** pass the run's reasoning effort as --reasoning ([415b971](https://github.com/microvac-ai/microvac/commit/415b971a9e18e0599b4da49cf580c9fe30547b75))
* **microvac:** add Daneel from the guardrails tab and show its setup ([91ba902](https://github.com/microvac-ai/microvac/commit/91ba9021c7c58ebc82c429fb6be5c05311bde7e0))
* **microvac:** add the openui-cards plugin (card library, validation, renderer) ([b36f03f](https://github.com/microvac-ai/microvac/commit/b36f03f82e7e26930f3971a3979d4960b338bcb9))
* **microvac:** build plugin client faces with esbuild ([56090c0](https://github.com/microvac-ai/microvac/commit/56090c0fc9a39689948270e62cf0f73d7c56663c))
* **microvac:** build the mobile bottom bar from a registry that plugins contribute to ([175e779](https://github.com/microvac-ai/microvac/commit/175e779464a00bf3348604da385061f10b378d45))
* **microvac:** bundle a blocked plugin with the Blocked page and its actions ([20c7dc5](https://github.com/microvac-ai/microvac/commit/20c7dc5a9e20134b5c0e76882da2f0ca362ffae3))
* **microvac:** bundle a bottom-bar plugin holding the instance layout ([e79e12f](https://github.com/microvac-ai/microvac/commit/e79e12fc6aa1f1b8216aada05f5d586d5df20e1b))
* **microvac:** bundle a decisions-classic plugin showing the upstream page and card ([b51abcb](https://github.com/microvac-ai/microvac/commit/b51abcb45a531c505f128c854c119c38afb8b439))
* **microvac:** bundle a decisions-native plugin with the answer-first Decisions page ([09dcb2a](https://github.com/microvac-ai/microvac/commit/09dcb2a0c0eb1f52af85d3f59cbd5381b0437f75))
* **microvac:** config routes tests and a Changes tab with undo in the plugins settings ([08d89f6](https://github.com/microvac-ai/microvac/commit/08d89f6894100e473c9b9b6a4ac212960d7c4238))
* **microvac:** config tools for MCP with elicitation or standing-issue confirmation ([653f2bb](https://github.com/microvac-ai/microvac/commit/653f2bb23a23c143cbb17f72bfc8441c89081e22))
* **microvac:** config.json keys in the configuration catalog ([33c4209](https://github.com/microvac-ai/microvac/commit/33c42092dd3ae903191596d8578d4f589f4ff316))
* **microvac:** configuration catalog, journal and config tools service (Daneel slice 1) ([4f8120b](https://github.com/microvac-ai/microvac/commit/4f8120b0c4d8fe64c6d46d3736041a4197b27c9a))
* **microvac:** Configure Microvac grants, risk-based confirmations, delegation mode and secret links (Daneel slice 2) ([818b7b5](https://github.com/microvac-ai/microvac/commit/818b7b59189effee02a892fe93a5687a6ff8187f))
* **microvac:** crawl DSH packages for compatibility and hide the incompatible listings ([8cf0ed6](https://github.com/microvac-ai/microvac/commit/8cf0ed68f2264fd8f1cf41396146b96391412d8e))
* **microvac:** Daneel plugin, one configuring agent per company with the Daneel skill (Daneel slice 3) ([5fdd8bd](https://github.com/microvac-ai/microvac/commit/5fdd8bdc2ce3ef79ef30800ea2d99cba1358c573))
* **microvac:** disable, remove and change the version of a microvac.yml plugin ([f2e210f](https://github.com/microvac-ai/microvac/commit/f2e210f488702d003382464bea29ed3cd4302cc0))
* **microvac:** give client plugins the versioned Microvac UI module ([7288dec](https://github.com/microvac-ai/microvac/commit/7288decfa9d8368da472fa203b77490b84f7da98))
* **microvac:** give page plugins tasks, block reasons and the assignee picker in Microvac UI 1.2 ([5fe43a9](https://github.com/microvac-ai/microvac/commit/5fe43a94a858aa2534573dbcdd1304d29042897f))
* **microvac:** give page plugins the decision building blocks in Microvac UI 1.1 ([f0985a0](https://github.com/microvac-ai/microvac/commit/f0985a0781a36484a136998a28e1f6cf27f6497f))
* **microvac:** guardrails tab for the delegation mode, grants and pending confirmations ([ddc7f46](https://github.com/microvac-ai/microvac/commit/ddc7f464b802663d0b8436400665af0142cd18e5))
* **microvac:** label pre-update backups, restore them on rollback, drain across minor versions ([909f1b6](https://github.com/microvac-ai/microvac/commit/909f1b6459421ab89aa37b2633f83d1062057427))
* **microvac:** let a plugin provide the agent interaction card ([2cde4e2](https://github.com/microvac-ai/microvac/commit/2cde4e261bc79dac13547fa64e446d1f5340ddcf))
* **microvac:** let plugins provide pages and their navigation counts ([fcb95cf](https://github.com/microvac-ai/microvac/commit/fcb95cf868f4b4eeb03d2458677c1cb7e4d1bd3e))
* **microvac:** let the issue list filter by any registered block reason ([88aa698](https://github.com/microvac-ai/microvac/commit/88aa6986fd29d7f6f833b060229ecef1fef2a4a2))
* **microvac:** list the Blocked page in the sidebar, under Decisions ([1517d96](https://github.com/microvac-ai/microvac/commit/1517d968efa69cfed5be5a73e1ec858d1974a8a8))
* **microvac:** manage a plugin's lifecycle from its detail page ([fc88865](https://github.com/microvac-ai/microvac/commit/fc88865e82415c06ec4770bb9f6df9137dea8be7))
* **microvac:** marketplace sources in microvac.yml, listings and update checks ([f1db815](https://github.com/microvac-ai/microvac/commit/f1db8154d7fd5b848cf53b0a6f707440edca8967))
* **microvac:** Marketplace tab with one-click install behind a trust popup ([77a76a6](https://github.com/microvac-ai/microvac/commit/77a76a69298259d7ef5ef9a7877d599949501b08))
* **microvac:** name the pending question in the awaiting-answer block reason ([7e3ba4e](https://github.com/microvac-ai/microvac/commit/7e3ba4e432219814184f830780d1b1d04a787c95))
* **microvac:** open the question's card from a push notification ([cda4523](https://github.com/microvac-ai/microvac/commit/cda45230a20afb1eaf82e5d09f18b2864edb7cae))
* **microvac:** publish the [@microvac](https://github.com/microvac) packages to npm on every release ([264b71a](https://github.com/microvac-ai/microvac/commit/264b71af90fb234d84486d3bc12c55b784b6c558))
* **microvac:** relabel connector catalog and unify Settings > Plugins entry ([8eba666](https://github.com/microvac-ai/microvac/commit/8eba6662cc1b4e24cbd3b789f6f2433d0e37b0d1))
* **microvac:** Report to agent defaults to the company's Daneel on the Blocked page ([564a913](https://github.com/microvac-ai/microvac/commit/564a9135c71ffcfd986fc37d76777fcc92b06f0d))
* **microvac:** route /blocked to the page a plugin provides, else the Inbox Blocked tab ([ee7e947](https://github.com/microvac-ai/microvac/commit/ee7e947c697f55b919bb4122713cd0519e4ab77e))
* **microvac:** run the managed install and update under the Microvac names ([1fc67b7](https://github.com/microvac-ai/microvac/commit/1fc67b785c636e9a2383b27c5ae84d93e8a25ae0))
* **microvac:** show DSH compatibility in the Marketplace, incompatible plugins behind a toggle ([371cf04](https://github.com/microvac-ai/microvac/commit/371cf04c938ecb31409580e2445df7018be4da5f))
* **microvac:** show why a plugin's client face did not start ([45aa8ef](https://github.com/microvac-ai/microvac/commit/45aa8efaae01d761dbb5e8ca1351ae2d4d741cb2))
* **microvac:** start new instances with the Blocked page ([e81ea77](https://github.com/microvac-ai/microvac/commit/e81ea7716dbd1057c6999c283ad29d2a20dfed62))
* **microvac:** start new instances with the decisions-classic plugin ([a54717e](https://github.com/microvac-ai/microvac/commit/a54717e2d275748e97565cdc4bf1f219a938222e))
* **microvac:** start new instances with the native Decisions page ([0c21867](https://github.com/microvac-ai/microvac/commit/0c21867ec1c332bf8bc47c434189778c6264d07d))
* **microvac:** startup safety net window in the config policy ([21eeb9c](https://github.com/microvac-ai/microvac/commit/21eeb9ce6e7701f7fe8d613e10a5526e934ee575))
* **microvac:** state the trust level of a reviewed package, official Microvac only with microvac-ai provenance ([163c335](https://github.com/microvac-ai/microvac/commit/163c335fb153c9f444347d416012bb454fbff491))
* **microvac:** stateful MCP sessions on the personal endpoint through a hook point ([e715b4d](https://github.com/microvac-ai/microvac/commit/e715b4de2c84562b383ee9a24c0dbb88156e324f))
* **microvac:** supervised restart and startup safety net for config.json writes ([d439739](https://github.com/microvac-ai/microvac/commit/d439739a5cef59e1aaf203fc63bd3af897236ce1))
* **microvac:** task routing plugin ([1a6eae7](https://github.com/microvac-ai/microvac/commit/1a6eae76f9c8fe949eb81da2b3b5913d4d3218cd))
* **microvac:** unified Installed list with trust levels and plugin detail page ([d316531](https://github.com/microvac-ai/microvac/commit/d316531cc52aa0b4ce22882630b97f57de83ca2a))
* **release:** rename published packages to the [@microvac](https://github.com/microvac) scope ([2b5c08e](https://github.com/microvac-ai/microvac/commit/2b5c08e1475956c30ddd0df28ce66bb3670dc588))
* **server:** add an entry to microvac.yml from the plugin settings ([1c482c6](https://github.com/microvac-ai/microvac/commit/1c482c6d0a6abd39961b1b3c4a7cc805726c7815))
* **server:** add the kernel hook registry ([c883e51](https://github.com/microvac-ai/microvac/commit/c883e514ac8f8deb71fa094a60fb1c8898a81e68))
* **server:** block reason registry with three default reasons ([a0aaf53](https://github.com/microvac-ai/microvac/commit/a0aaf536323fa94eddd19a7879315cdacd6e0ce3))
* **server:** boot Paperclip as the legacy plugin of a Cordis kernel ([a88c24d](https://github.com/microvac-ai/microvac/commit/a88c24dac154d91cd7165ec14cc67568e42d6cb6))
* **server:** check, start and follow core updates from the instance ([7edefcc](https://github.com/microvac-ai/microvac/commit/7edefcc8b7d8609e650529781378da6603eb9124))
* **server:** describe a Cordis plugin's config schema as a form tree ([5ee1055](https://github.com/microvac-ai/microvac/commit/5ee1055438f5f2a293684b4acf30c3695dbb4e27))
* **server:** drop run settings when an issue moves to another adapter ([0c3ed0e](https://github.com/microvac-ai/microvac/commit/0c3ed0eeec6520f0db616f38ed858c2ef0917b85))
* **server:** install a Cordis plugin from npm after admin review ([c9c3426](https://github.com/microvac-ai/microvac/commit/c9c342613edd3cd06080a71dde5ddcd0298bddfa))
* **server:** keep plugin cards out of chat channel publications ([ad2a5c6](https://github.com/microvac-ai/microvac/commit/ad2a5c6828ea1cf943fd72bdb818c377259a7b90))
* **server:** load the Hermes adapter package as the first extracted Cordis plugin ([b0ffa6b](https://github.com/microvac-ai/microvac/commit/b0ffa6bce20fd78d0530c3de29b50c17f89f479f))
* **server:** merge run settings through one module and record them on the run ([9db093a](https://github.com/microvac-ai/microvac/commit/9db093a57fd0213682af3bdbd06e6d9a5cb40acb))
* **server:** mount microvac.yml under the loader and resolve the bundled plugins from the server package ([a13e8d8](https://github.com/microvac-ai/microvac/commit/a13e8d870373cb56452ee7e75d8a1cc27c7d11f0))
* **server:** native PR CI watch frees the run slot (MON-1168) ([608f927](https://github.com/microvac-ai/microvac/commit/608f927a27f795bf4c617bf6bd4cf4740e68c076))
* **server:** push notifications plugin for block reasons ([c553d4c](https://github.com/microvac-ai/microvac/commit/c553d4ccdc97b97ae120f3a1b901f14d53f17a92))
* **server:** read and write plugin configs in microvac.yml with hot reload ([16974dc](https://github.com/microvac-ai/microvac/commit/16974dc032d577dafeca44408edbb0094d626f24))
* **server:** serve client plugins under /plugins through the web carrier ([2128e8c](https://github.com/microvac-ai/microvac/commit/2128e8cf1e67a4d80726ddb54477f673a87e5626))
* **server:** serve Cordis plugin settings to instance admins ([65e31af](https://github.com/microvac-ai/microvac/commit/65e31af84bf8014e0bf5e53c3c07a53a409b2e43))
* **server:** start the server through the Microvac kernel ([7a47dd2](https://github.com/microvac-ai/microvac/commit/7a47dd2f7b556ec14417b52109ac86ed638583e4))
* **server:** validate plugin cards through the interaction.pluginCard.validate hook ([fcdb3fb](https://github.com/microvac-ai/microvac/commit/fcdb3fba5095b097b7ddf1120ab48cd9a82ac974))
* **server:** web push encryption and VAPID on node crypto ([0e2d4c9](https://github.com/microvac-ai/microvac/commit/0e2d4c902cb88afb1113ad2ca39e5d6769106341))
* **settings:** catégories Apparence et Mise à jour (MON-1158) ([#60](https://github.com/microvac-ai/microvac/issues/60)) ([afc1615](https://github.com/microvac-ai/microvac/commit/afc16158a0b8b33d59aa4510d515e20537ce6bdc))
* **shared:** add plugin_card interaction kind and contract (ADR 0015) ([b935ffc](https://github.com/microvac-ai/microvac/commit/b935ffcbdcbf9936cb4104ef7e5658ed143a0b7f))
* **shared:** derived block reason on issue reads ([d8dda08](https://github.com/microvac-ai/microvac/commit/d8dda08960ddd914ce47959e6f3712400ddf0a04))
* **skills:** generate the openui-cards skill from the card library ([f17010a](https://github.com/microvac-ai/microvac/commit/f17010ac9da0ba1244f72c10d4fa59cc7f2a6b27))
* **ui:** add the Cordis plugins settings screen ([5acd54c](https://github.com/microvac-ai/microvac/commit/5acd54cfa269b18eaccb4439a7c8c431daded07a))
* **ui:** add the Microvac UI card body registry (1.3.0, ADR 0015) ([415a7c7](https://github.com/microvac-ai/microvac/commit/415a7c76767a828639b98f0494cd2bfbb7b1286d))
* **ui:** badge the settings entries for a core update notice ([a7abe6c](https://github.com/microvac-ai/microvac/commit/a7abe6c01a797a63ba802588936089878ca56a32))
* **ui:** boot the browser kernel from the served client plugins ([9d4c8f0](https://github.com/microvac-ai/microvac/commit/9d4c8f057c8746575a94ede3fa4137ecad0c01e4))
* **ui:** build Hermes run settings pickers from the adapter's catalog and show them on the run ([702f388](https://github.com/microvac-ai/microvac/commit/702f3884b5cf205f9bdf86712b00cb4ef9162136))
* **ui:** draw plugin cards through a Microvac card body slot ([6acb223](https://github.com/microvac-ai/microvac/commit/6acb223da83d8ab3e6effed6fd17ddc6326467ea))
* **ui:** expose form, tab and fold components in Microvac UI 1.4.0 ([c302081](https://github.com/microvac-ai/microvac/commit/c302081afceb927d8a765634dea8099daf673e77))
* **ui:** give client plugins synchronous UI hook points ([c90f73a](https://github.com/microvac-ai/microvac/commit/c90f73a2c762bc4cf585faddf7469fbb0262546c))
* **ui:** give Microvac a 70s sci-fi planet icon ([bb722cd](https://github.com/microvac-ai/microvac/commit/bb722cdc6b6af46e5c00d282dd25dc7b996ccad6))
* **ui:** group and filter Needs You by category ([f7e91a6](https://github.com/microvac-ai/microvac/commit/f7e91a6aa613a055b172958562d786b9a53792c5))
* **ui:** host Microvac slots next to Paperclip slot types ([037c1b9](https://github.com/microvac-ai/microvac/commit/037c1b9fc657bdde04379367e6a23a89c90af3f8))
* **ui:** name the PWA manifest and HTML shell Microvac ([de69196](https://github.com/microvac-ai/microvac/commit/de69196581691747e807f08ca210756325e87cb1))
* **ui:** one-click task prioritize action (MON-1155) ([#56](https://github.com/microvac-ai/microvac/issues/56)) ([a16e427](https://github.com/microvac-ai/microvac/commit/a16e427b195e988b98bcaa87622e26b6548ee7a4))
* **ui:** rebrand user-facing text to Microvac at build time ([0df12a1](https://github.com/microvac-ai/microvac/commit/0df12a12a7ccab2e32327bb7f36656558209f589))
* **ui:** recolour the constellation icon with the Baldur palette ([93d14b6](https://github.com/microvac-ai/microvac/commit/93d14b68981f97bd4a889c9ec0f58ce691b60a0c))
* **ui:** redraw the icon as a constellation of orbiting planets ([0210531](https://github.com/microvac-ai/microvac/commit/021053113d086f103dd9d3435c2f0f7ac114c140))
* **ui:** réglage de position gauche/droite des notifications (MON-1161) ([#61](https://github.com/microvac-ai/microvac/issues/61)) ([db9c351](https://github.com/microvac-ai/microvac/commit/db9c351b02d4cd27e3bb3675849016cd8220282d))
* **ui:** render Paperclip slot outlets through the kernel slot registry ([b720ce5](https://github.com/microvac-ai/microvac/commit/b720ce5f853eb5c6afdc9ee07966060dc4569dc0))
* **ui:** reorder the left sidebar menu from Settings (MON-1154) ([#55](https://github.com/microvac-ai/microvac/issues/55)) ([733ce61](https://github.com/microvac-ai/microvac/commit/733ce61cb40ab6f0e6ce6a64f58670957340b980))
* **ui:** review and install a Cordis plugin from the settings page ([899d5c3](https://github.com/microvac-ai/microvac/commit/899d5c3daef5c27b84e06803995850d70c5cc95e))
* **ui:** ship Microvac app icons ([bdcd0bc](https://github.com/microvac-ai/microvac/commit/bdcd0bc80ce570e36de3996e423034aabdcc8a9f))
* **ui:** show and filter tasks by block reason ([b217a18](https://github.com/microvac-ai/microvac/commit/b217a180d47e4145f1d3ebcfbab476a3c517db2c))
* **ui:** startup safety net banner in the configuration changes tab ([5d53b7c](https://github.com/microvac-ai/microvac/commit/5d53b7c7691406add96ed1590701573eccbbcac9))
* **ui:** turn push notifications on from the profile settings ([b88bc55](https://github.com/microvac-ai/microvac/commit/b88bc55ad6c30ab97d1866e3ec89f24617b65d99))
* **ui:** update the instance from the board ([0370379](https://github.com/microvac-ai/microvac/commit/03703799bb7196f395107b35b4d2dc7b72d628da))

# [0.1.0-rc.40](https://github.com/microvac-ai/microvac/compare/microvac-v0.1.0-rc.39...microvac-v0.1.0-rc.40) (2026-12-04)


### Features

* **decisions:** harmoniser le design des cartes Décisions avec les cartes de questions ([#87](https://github.com/microvac-ai/microvac/issues/87)) ([da7ef4d](https://github.com/microvac-ai/microvac/commit/da7ef4dd86ef4ffc07a8b38d8125aea2315e4e5b))
* **server:** attach a task mode's skill to every run of the task (MON-1206) ([f98abab](https://github.com/microvac-ai/microvac/commit/f98ababe801b3172e3512ee3e2c7adcad365dc72))
* **server:** list the task modes a company can use (MON-1206) ([192c1d6](https://github.com/microvac-ai/microvac/commit/192c1d61f68f0cf38c2e91bd40486f9cef26f58e))
* **server:** task mode hooks for prompt, run liveness, plan review and run end (MON-1206) ([3ba3f6d](https://github.com/microvac-ai/microvac/commit/3ba3f6de0ab0e0967b32b205e1192f81ac0831bb))
* **ui:** plugin task mode picker in the new-task dialog and mode badges (MON-1206) ([1c0f137](https://github.com/microvac-ai/microvac/commit/1c0f137cc2ecadd81580f39cd9f0ce10f53790db))

# [0.1.0-rc.39](https://github.com/microvac-ai/microvac/compare/microvac-v0.1.0-rc.38...microvac-v0.1.0-rc.39) (2026-12-04)


### Bug Fixes

* **microvac:** resolveBaseMode leaves non-plugin values unchanged so upstream checks keep their meaning (MON-1206) ([8e53407](https://github.com/microvac-ai/microvac/commit/8e534073a4992eec555996dec72a4ccdbf38f34e))


### Features

* **server:** resolve plugin task modes to their base at ~25 upstream call sites (MON-1206) ([d0785db](https://github.com/microvac-ai/microvac/commit/d0785db1a8f8be4de26a9274e7a7d6eb52e01f3b))
* **server:** task mode registry, base-mode resolution in upstream checks, 422 on unavailable modes (MON-1206) ([fbe5c1f](https://github.com/microvac-ai/microvac/commit/fbe5c1f0750cb8a78a681f83c7e4aef0347f41da))
* **shared:** task mode ids, base-mode resolver and open workMode validation (MON-1206) ([dc46ac8](https://github.com/microvac-ai/microvac/commit/dc46ac82a61b1bd4bbac084c9033071cc8976bee))

# [0.1.0-rc.38](https://github.com/microvac-ai/microvac/compare/microvac-v0.1.0-rc.37...microvac-v0.1.0-rc.38) (2026-12-04)


### Bug Fixes

* **sidebar:** point share feedback link to GitHub issues (MON-1196) ([#79](https://github.com/microvac-ai/microvac/issues/79)) ([3d0f657](https://github.com/microvac-ai/microvac/commit/3d0f6576cc13d2b32136b16ea683ef7ffeb256e0))


### Features

* **microvac:** group the Blocked page by root cause (MON-1195) ([#80](https://github.com/microvac-ai/microvac/issues/80)) ([c3051c2](https://github.com/microvac-ai/microvac/commit/c3051c250d652fe4742279defc66db68b064d8ae))
* **sidebar:** hide menu entries and drag-reorder in place (MON-1197) ([#82](https://github.com/microvac-ai/microvac/issues/82)) ([1c3aed9](https://github.com/microvac-ai/microvac/commit/1c3aed92a7ad564572a8f6d088a561e8343ce41f))

# [0.1.0-rc.37](https://github.com/microvac-ai/microvac/compare/microvac-v0.1.0-rc.36...microvac-v0.1.0-rc.37) (2026-12-04)


### Bug Fixes

* **ui:** give kernel slot occupants the page contexts around their outlet ([48dda69](https://github.com/microvac-ai/microvac/commit/48dda69405c1476eccd96697882c8a221813bd36))

# [0.1.0-rc.36](https://github.com/microvac-ai/microvac/compare/microvac-v0.1.0-rc.35...microvac-v0.1.0-rc.36) (2026-12-04)


### Bug Fixes

* **heartbeat:** reconnect adopted runs' output after a hot restart (MON-1175) ([#74](https://github.com/microvac-ai/microvac/issues/74)) ([f28cfa6](https://github.com/microvac-ai/microvac/commit/f28cfa6db2132d21aaa60257a71b8206dbfc51ed)), closes [#26](https://github.com/microvac-ai/microvac/issues/26) [#54](https://github.com/microvac-ai/microvac/issues/54) [#55](https://github.com/microvac-ai/microvac/issues/55) [#56](https://github.com/microvac-ai/microvac/issues/56) [#60](https://github.com/microvac-ai/microvac/issues/60) [#61](https://github.com/microvac-ai/microvac/issues/61)

# [0.1.0-rc.35](https://github.com/microvac-ai/microvac/compare/microvac-v0.1.0-rc.34...microvac-v0.1.0-rc.35) (2026-12-04)


### Bug Fixes

* **microvac:** read the settings slot owner props where the renderer puts them ([6bf48f8](https://github.com/microvac-ai/microvac/commit/6bf48f8605f6b16e44b05ceff93389ea8d85aa9d))

# [0.1.0-rc.34](https://github.com/microvac-ai/microvac/compare/microvac-v0.1.0-rc.33...microvac-v0.1.0-rc.34) (2026-12-04)


### Bug Fixes

* **heartbeat:** reconnect adopted runs' output after a hot restart (MON-1175) ([336561f](https://github.com/microvac-ai/microvac/commit/336561f6bb9d3864f84c3ba2eee28e3addc045d6))
* **server:** offer a newer stable release on the beta channel ([97f204d](https://github.com/microvac-ai/microvac/commit/97f204d2bfc021036db9f076fad5ccfc57b4c7c5))

# [0.1.0-rc.33](https://github.com/microvac-ai/microvac/compare/microvac-v0.1.0-rc.32...microvac-v0.1.0-rc.33) (2026-12-04)


### Bug Fixes

* **microvac:** rebuild the task routing client bundle ([3dd7b0e](https://github.com/microvac-ai/microvac/commit/3dd7b0e6d529060976e2cbf719060c41942e52d0)), closes [#64](https://github.com/microvac-ai/microvac/issues/64)
* **microvac:** rebuild the task routing client bundle with its slot id ([4dd01f0](https://github.com/microvac-ai/microvac/commit/4dd01f05f24b3d58dd6580df969ac5081370aa51))


### Features

* **server:** native PR CI watch frees the run slot (MON-1168) ([608f927](https://github.com/microvac-ai/microvac/commit/608f927a27f795bf4c617bf6bd4cf4740e68c076))

# [0.1.0-rc.32](https://github.com/microvac-ai/microvac/compare/microvac-v0.1.0-rc.31...microvac-v0.1.0-rc.32) (2026-12-04)


### Bug Fixes

* **heartbeat:** type the Hermes profile key over an aliased agents table ([64334e7](https://github.com/microvac-ai/microvac/commit/64334e7def69b89374d105b16e0a0b91db0b4472))


### Features

* **heartbeat:** runs wait for an instance slot or a shared Hermes profile inside Microvac (MON-1176) ([b6781fb](https://github.com/microvac-ai/microvac/commit/b6781fb941997ab15b81b87f359ecccd4b8320a4))

# [0.1.0-rc.31](https://github.com/microvac-ai/microvac/compare/microvac-v0.1.0-rc.30...microvac-v0.1.0-rc.31) (2026-12-03)


### Bug Fixes

* **microvac:** give the task routing settings panel its list slot id ([febc36a](https://github.com/microvac-ai/microvac/commit/febc36a338b5ef0eea2cc1531a4567c892972b88))
* **ui:** bring the MON-1142 decision card fix from main into rc ([ef35151](https://github.com/microvac-ai/microvac/commit/ef3515113471d6a91b9534d4a5cccf946971de54)), closes [#52](https://github.com/microvac-ai/microvac/issues/52)
* **ui:** Cmd/Ctrl+Enter submits a question card from anywhere (MON-1162) ([#62](https://github.com/microvac-ai/microvac/issues/62)) ([d43cf06](https://github.com/microvac-ai/microvac/commit/d43cf06699afda3e75227cdbf6a2ec3e687ca5ef))
* **ui:** couleur des boutons de décision + liens cross-issue cliquables (MON-1142) ([#52](https://github.com/microvac-ai/microvac/issues/52)) ([ba6050b](https://github.com/microvac-ai/microvac/commit/ba6050b2cb4be65ec1420c09f117a22aadabe793)), closes [#26](https://github.com/microvac-ai/microvac/issues/26)
* **ui:** declare Microvac slots before client plugins register into them ([e0867eb](https://github.com/microvac-ai/microvac/commit/e0867eb822ad69c4170760f2fa6aa011c2ac15fd))


### Features

* **blocked:** choisir le tri de la page Blocked (par type ou chronologique) ([ad73fb2](https://github.com/microvac-ai/microvac/commit/ad73fb2a7aed1093169a0b464fdb1d1acc9f9035))
* **ui:** réglage de position gauche/droite des notifications (MON-1161) ([#61](https://github.com/microvac-ai/microvac/issues/61)) ([db9c351](https://github.com/microvac-ai/microvac/commit/db9c351b02d4cd27e3bb3675849016cd8220282d))

# [0.1.0-rc.30](https://github.com/microvac-ai/microvac/compare/microvac-v0.1.0-rc.29...microvac-v0.1.0-rc.30) (2026-12-03)


### Bug Fixes

* **microvac:** keep an idle server quiet with task routing ([fabe7d6](https://github.com/microvac-ai/microvac/commit/fabe7d61aaf1a98946e0df8b2928fd7e387c4da0))
* **microvac:** type the task routing port for declaration emit ([bf1065d](https://github.com/microvac-ai/microvac/commit/bf1065d96d2be15607e63fef56ed5f944edad7fb))


### Features

* **microvac:** task routing plugin ([1a6eae7](https://github.com/microvac-ai/microvac/commit/1a6eae76f9c8fe949eb81da2b3b5913d4d3218cd))
* **settings:** catégories Apparence et Mise à jour (MON-1158) ([#60](https://github.com/microvac-ai/microvac/issues/60)) ([afc1615](https://github.com/microvac-ai/microvac/commit/afc16158a0b8b33d59aa4510d515e20537ce6bdc))

# [0.1.0-rc.29](https://github.com/microvac-ai/microvac/compare/microvac-v0.1.0-rc.28...microvac-v0.1.0-rc.29) (2026-12-03)


### Bug Fixes

* **cli:** keep agent runs alive across a Microvac service restart ([8827f71](https://github.com/microvac-ai/microvac/commit/8827f71639a11a64d3003923a0fd7c8b4f43f800))
* **server:** link the release notes when GitHub does not answer ([8269786](https://github.com/microvac-ai/microvac/commit/82697867360a05aaf7862d28796cc4694076927d))
* **ui:** hide the Update button while an update runs ([9b9f94f](https://github.com/microvac-ai/microvac/commit/9b9f94ff349d12572bb48dbda57a0a9256640038))


### Features

* **blocked:** distinguish stuck tasks from merely waiting ones ([c1da935](https://github.com/microvac-ai/microvac/commit/c1da935d525337305e724fcc11fca23bb34a6311))
* **ui:** one-click task prioritize action (MON-1155) ([#56](https://github.com/microvac-ai/microvac/issues/56)) ([a16e427](https://github.com/microvac-ai/microvac/commit/a16e427b195e988b98bcaa87622e26b6548ee7a4))

# [0.1.0-rc.28](https://github.com/microvac-ai/microvac/compare/microvac-v0.1.0-rc.27...microvac-v0.1.0-rc.28) (2026-12-03)


### Features

* **ui:** reorder the left sidebar menu from Settings (MON-1154) ([#55](https://github.com/microvac-ai/microvac/issues/55)) ([733ce61](https://github.com/microvac-ai/microvac/commit/733ce61cb40ab6f0e6ce6a64f58670957340b980))

# [0.1.0-rc.27](https://github.com/microvac-ai/microvac/compare/microvac-v0.1.0-rc.26...microvac-v0.1.0-rc.27) (2026-12-03)


### Bug Fixes

* **ui:** restaurer le point d'indicateur non-lu dans l'Inbox (MON-1153) ([#54](https://github.com/microvac-ai/microvac/issues/54)) ([ed06176](https://github.com/microvac-ai/microvac/commit/ed061766ce7038a315017604d918de68d066eb07))

# [0.1.0-rc.26](https://github.com/microvac-ai/microvac/compare/microvac-v0.1.0-rc.25...microvac-v0.1.0-rc.26) (2026-12-03)


### Bug Fixes

* **ui:** badge rouge pour le compteur de tâches bloquées (MON-1147) ([7b62c01](https://github.com/microvac-ai/microvac/commit/7b62c01b7953d49e407311836f3a83456a2040ff))

# [0.1.0-rc.25](https://github.com/microvac-ai/microvac/compare/microvac-v0.1.0-rc.24...microvac-v0.1.0-rc.25) (2026-12-03)


### Features

* **ui:** badge the settings entries for a core update notice ([a7abe6c](https://github.com/microvac-ai/microvac/commit/a7abe6c01a797a63ba802588936089878ca56a32))

# [0.1.0-rc.24](https://github.com/microvac-ai/microvac/compare/microvac-v0.1.0-rc.23...microvac-v0.1.0-rc.24) (2026-12-03)


### Bug Fixes

* **microvac:** show the update log as the terminal shows it ([32d2eef](https://github.com/microvac-ai/microvac/commit/32d2eef258e70b0b18f671fcdcbafecb02c19ec9))

# [0.1.0-rc.23](https://github.com/microvac-ai/microvac/compare/microvac-v0.1.0-rc.22...microvac-v0.1.0-rc.23) (2026-12-03)


### Features

* **ui:** update the instance from the board ([0370379](https://github.com/microvac-ai/microvac/commit/03703799bb7196f395107b35b4d2dc7b72d628da))

# [0.1.0-rc.22](https://github.com/microvac-ai/microvac/compare/microvac-v0.1.0-rc.21...microvac-v0.1.0-rc.22) (2026-12-03)


### Features

* **cli:** restore a version with its pre-update backup and force adoption ([aeb263c](https://github.com/microvac-ai/microvac/commit/aeb263c9097c87fd34786a19aabdc3a5884e3dd5))
* **cli:** set the update channel and install an exact version on a channel ([91c6714](https://github.com/microvac-ai/microvac/commit/91c6714d34dceabf3ff08ba678949fb67705ab40))
* **server:** check, start and follow core updates from the instance ([7edefcc](https://github.com/microvac-ai/microvac/commit/7edefcc8b7d8609e650529781378da6603eb9124))

# [0.1.0-rc.21](https://github.com/microvac-ai/microvac/compare/microvac-v0.1.0-rc.20...microvac-v0.1.0-rc.21) (2026-12-03)


### Features

* **microvac:** add the openui-cards plugin (card library, validation, renderer) ([b36f03f](https://github.com/microvac-ai/microvac/commit/b36f03f82e7e26930f3971a3979d4960b338bcb9))
* **skills:** generate the openui-cards skill from the card library ([f17010a](https://github.com/microvac-ai/microvac/commit/f17010ac9da0ba1244f72c10d4fa59cc7f2a6b27))
* **ui:** expose form, tab and fold components in Microvac UI 1.4.0 ([c302081](https://github.com/microvac-ai/microvac/commit/c302081afceb927d8a765634dea8099daf673e77))

# [0.1.0-rc.20](https://github.com/microvac-ai/microvac/compare/microvac-v0.1.0-rc.19...microvac-v0.1.0-rc.20) (2026-12-03)


### Bug Fixes

* **runner:** install Copilot assets from an npm install under a 002 umask ([cd4ce8d](https://github.com/microvac-ai/microvac/commit/cd4ce8d21224394530bd998bace0f7727fd385dd))


### Features

* **decisions-native:** draw plugin cards through the card body registry ([393b6c8](https://github.com/microvac-ai/microvac/commit/393b6c8d9accf1414d93f85b67d933e9a6dfbd38))
* **ui:** add the Microvac UI card body registry (1.3.0, ADR 0015) ([415a7c7](https://github.com/microvac-ai/microvac/commit/415a7c76767a828639b98f0494cd2bfbb7b1286d))

# [0.1.0-rc.19](https://github.com/microvac-ai/microvac/compare/microvac-v0.1.0-rc.18...microvac-v0.1.0-rc.19) (2026-12-03)


### Bug Fixes

* **shared:** keep the plugin card result and payload assignable to the interaction unions ([3567c27](https://github.com/microvac-ai/microvac/commit/3567c271c4e70aa911930347611bba054e805f6e))


### Features

* **server:** keep plugin cards out of chat channel publications ([ad2a5c6](https://github.com/microvac-ai/microvac/commit/ad2a5c6828ea1cf943fd72bdb818c377259a7b90))
* **server:** validate plugin cards through the interaction.pluginCard.validate hook ([fcdb3fb](https://github.com/microvac-ai/microvac/commit/fcdb3fba5095b097b7ddf1120ab48cd9a82ac974))
* **shared:** add plugin_card interaction kind and contract (ADR 0015) ([b935ffc](https://github.com/microvac-ai/microvac/commit/b935ffcbdcbf9936cb4104ef7e5658ed143a0b7f))
* **ui:** draw plugin cards through a Microvac card body slot ([6acb223](https://github.com/microvac-ai/microvac/commit/6acb223da83d8ab3e6effed6fd17ddc6326467ea))

# [0.1.0-rc.18](https://github.com/microvac-ai/microvac/compare/microvac-v0.1.0-rc.17...microvac-v0.1.0-rc.18) (2026-12-03)


### Bug Fixes

* **microvac:** accept the server published as @microvac/server ([b973ea4](https://github.com/microvac-ai/microvac/commit/b973ea438d228359c4b07cd55ca8e58919f3418e))


### Features

* **microvac:** config tools for MCP with elicitation or standing-issue confirmation ([653f2bb](https://github.com/microvac-ai/microvac/commit/653f2bb23a23c143cbb17f72bfc8441c89081e22))
* **microvac:** config.json keys in the configuration catalog ([33c4209](https://github.com/microvac-ai/microvac/commit/33c42092dd3ae903191596d8578d4f589f4ff316))
* **microvac:** startup safety net window in the config policy ([21eeb9c](https://github.com/microvac-ai/microvac/commit/21eeb9ce6e7701f7fe8d613e10a5526e934ee575))
* **microvac:** stateful MCP sessions on the personal endpoint through a hook point ([e715b4d](https://github.com/microvac-ai/microvac/commit/e715b4de2c84562b383ee9a24c0dbb88156e324f))
* **microvac:** supervised restart and startup safety net for config.json writes ([d439739](https://github.com/microvac-ai/microvac/commit/d439739a5cef59e1aaf203fc63bd3af897236ce1))
* **ui:** startup safety net banner in the configuration changes tab ([5d53b7c](https://github.com/microvac-ai/microvac/commit/5d53b7c7691406add96ed1590701573eccbbcac9))

# [0.1.0-rc.17](https://github.com/microvac-ai/microvac/compare/microvac-v0.1.0-rc.16...microvac-v0.1.0-rc.17) (2026-12-03)


### Bug Fixes

* **microvac:** apply answered confirmations on activity events instead of a startup timer ([617ef5f](https://github.com/microvac-ai/microvac/commit/617ef5ffe568323b87bcd2855a9f303748208084))
* **microvac:** publish [@microvac-named](https://github.com/microvac-named) workspace packages under their own name ([c3d974c](https://github.com/microvac-ai/microvac/commit/c3d974c6347a55913bee13053da6e74f978f6530))


### Features

* **microvac:** add Daneel from the guardrails tab and show its setup ([91ba902](https://github.com/microvac-ai/microvac/commit/91ba9021c7c58ebc82c429fb6be5c05311bde7e0))
* **microvac:** Configure Microvac grants, risk-based confirmations, delegation mode and secret links (Daneel slice 2) ([818b7b5](https://github.com/microvac-ai/microvac/commit/818b7b59189effee02a892fe93a5687a6ff8187f))
* **microvac:** Daneel plugin, one configuring agent per company with the Daneel skill (Daneel slice 3) ([5fdd8bd](https://github.com/microvac-ai/microvac/commit/5fdd8bdc2ce3ef79ef30800ea2d99cba1358c573))
* **microvac:** guardrails tab for the delegation mode, grants and pending confirmations ([ddc7f46](https://github.com/microvac-ai/microvac/commit/ddc7f464b802663d0b8436400665af0142cd18e5))
* **microvac:** Report to agent defaults to the company's Daneel on the Blocked page ([564a913](https://github.com/microvac-ai/microvac/commit/564a9135c71ffcfd986fc37d76777fcc92b06f0d))

# [0.1.0-rc.16](https://github.com/microvac-ai/microvac/compare/microvac-v0.1.0-rc.15...microvac-v0.1.0-rc.16) (2026-12-03)


### Bug Fixes

* **ci:** plan CI tests per event and balance them across shards by duration ([cee6047](https://github.com/microvac-ai/microvac/commit/cee604762d1eaf94a62e26b491a9f0e26fe719fc))
* **ci:** prebuild the Runner with its pinned toolchain and every binary the suites use ([e6a6421](https://github.com/microvac-ai/microvac/commit/e6a64214b7d577bf132e1fe8935eb1e4627df5f4))
* **ci:** retry a failed test once under the loaded parallel runner, as upstream PR CI does ([2a0f5d6](https://github.com/microvac-ai/microvac/commit/2a0f5d6eb3d53e1d9a6ce601d91fc7b23799846a))
* **ci:** run 16 duration-balanced test shards selected per event ([3045723](https://github.com/microvac-ai/microvac/commit/3045723c27d120e3afdb56d89d5d246d2cc06a48))
* **ci:** run native Runner suites together on one shard after one cargo build ([56513f0](https://github.com/microvac-ai/microvac/commit/56513f0f392a4fc172586e62191ae107d6f9f244))
* **ci:** share one test PostgreSQL server only when the upstream wrapper is available ([257221f](https://github.com/microvac-ai/microvac/commit/257221f81f73fd5cb350cae58874dcd83a220286))
* **microvac:** publish the bundled [@microvac](https://github.com/microvac) plugins the server depends on ([5e7b5fa](https://github.com/microvac-ai/microvac/commit/5e7b5faf565979a55027b7823f00983997630935))
* **microvac:** refuse config paths that reach an object prototype ([c89e53e](https://github.com/microvac-ai/microvac/commit/c89e53e57f2d6e69f124f869f4b47588ac58b22b))


### Features

* **microvac:** config routes tests and a Changes tab with undo in the plugins settings ([08d89f6](https://github.com/microvac-ai/microvac/commit/08d89f6894100e473c9b9b6a4ac212960d7c4238))
* **microvac:** configuration catalog, journal and config tools service (Daneel slice 1) ([4f8120b](https://github.com/microvac-ai/microvac/commit/4f8120b0c4d8fe64c6d46d3736041a4197b27c9a))

# [0.1.0-rc.15](https://github.com/microvac-ai/microvac/compare/microvac-v0.1.0-rc.14...microvac-v0.1.0-rc.15) (2026-12-02)


### Features

* **microvac:** label pre-update backups, restore them on rollback, drain across minor versions ([909f1b6](https://github.com/microvac-ai/microvac/commit/909f1b6459421ab89aa37b2633f83d1062057427))
* **microvac:** run the managed install and update under the Microvac names ([1fc67b7](https://github.com/microvac-ai/microvac/commit/1fc67b785c636e9a2383b27c5ae84d93e8a25ae0))

# [0.1.0-rc.14](https://github.com/microvac-ai/microvac/compare/microvac-v0.1.0-rc.13...microvac-v0.1.0-rc.14) (2026-12-02)


### Bug Fixes

* **microvac:** know the Blocked board route on the server ([b599b25](https://github.com/microvac-ai/microvac/commit/b599b2502cfa266db1c1bfbe4d37a2eb3f42c9ef)), closes [#26](https://github.com/microvac-ai/microvac/issues/26)

# [0.1.0-rc.13](https://github.com/microvac-ai/microvac/compare/microvac-v0.1.0-rc.12...microvac-v0.1.0-rc.13) (2026-12-02)


### Bug Fixes

* **microvac:** start the compatibility crawl from a marketplace search, never on an idle server ([fcd8b4b](https://github.com/microvac-ai/microvac/commit/fcd8b4beeb255aa4fc8e40adb54e550d046d02d9))


### Features

* **microvac:** crawl DSH packages for compatibility and hide the incompatible listings ([8cf0ed6](https://github.com/microvac-ai/microvac/commit/8cf0ed68f2264fd8f1cf41396146b96391412d8e))
* **microvac:** publish the [@microvac](https://github.com/microvac) packages to npm on every release ([264b71a](https://github.com/microvac-ai/microvac/commit/264b71af90fb234d84486d3bc12c55b784b6c558))
* **microvac:** show DSH compatibility in the Marketplace, incompatible plugins behind a toggle ([371cf04](https://github.com/microvac-ai/microvac/commit/371cf04c938ecb31409580e2445df7018be4da5f))

# [0.1.0-rc.12](https://github.com/microvac-ai/microvac/compare/microvac-v0.1.0-rc.11...microvac-v0.1.0-rc.12) (2026-12-02)


### Bug Fixes

* **microvac:** Blocked in the coordinator sidebar, with a company-prefixed link ([1a49ac5](https://github.com/microvac-ai/microvac/commit/1a49ac50938dd1335cbf78800d3bfcbfa0ec15a7))
* **microvac:** fold a long question so the answer controls stay in view ([8a25fe3](https://github.com/microvac-ai/microvac/commit/8a25fe3d72aae2429734b3d01f2fd5c0da7b12ea))
* **microvac:** list microvac.yml entries in file order, all-digit ids included ([b162b2c](https://github.com/microvac-ai/microvac/commit/b162b2c3fa7f0c22632c77ac3fcb4e47677676e0))


### Features

* **microvac:** build the mobile bottom bar from a registry that plugins contribute to ([175e779](https://github.com/microvac-ai/microvac/commit/175e779464a00bf3348604da385061f10b378d45))
* **microvac:** bundle a blocked plugin with the Blocked page and its actions ([20c7dc5](https://github.com/microvac-ai/microvac/commit/20c7dc5a9e20134b5c0e76882da2f0ca362ffae3))
* **microvac:** bundle a bottom-bar plugin holding the instance layout ([e79e12f](https://github.com/microvac-ai/microvac/commit/e79e12fc6aa1f1b8216aada05f5d586d5df20e1b))
* **microvac:** bundle a decisions-classic plugin showing the upstream page and card ([b51abcb](https://github.com/microvac-ai/microvac/commit/b51abcb45a531c505f128c854c119c38afb8b439))
* **microvac:** bundle a decisions-native plugin with the answer-first Decisions page ([09dcb2a](https://github.com/microvac-ai/microvac/commit/09dcb2a0c0eb1f52af85d3f59cbd5381b0437f75))
* **microvac:** disable, remove and change the version of a microvac.yml plugin ([f2e210f](https://github.com/microvac-ai/microvac/commit/f2e210f488702d003382464bea29ed3cd4302cc0))
* **microvac:** give page plugins tasks, block reasons and the assignee picker in Microvac UI 1.2 ([5fe43a9](https://github.com/microvac-ai/microvac/commit/5fe43a94a858aa2534573dbcdd1304d29042897f))
* **microvac:** give page plugins the decision building blocks in Microvac UI 1.1 ([f0985a0](https://github.com/microvac-ai/microvac/commit/f0985a0781a36484a136998a28e1f6cf27f6497f))
* **microvac:** let a plugin provide the agent interaction card ([2cde4e2](https://github.com/microvac-ai/microvac/commit/2cde4e261bc79dac13547fa64e446d1f5340ddcf))
* **microvac:** let the issue list filter by any registered block reason ([88aa698](https://github.com/microvac-ai/microvac/commit/88aa6986fd29d7f6f833b060229ecef1fef2a4a2))
* **microvac:** list the Blocked page in the sidebar, under Decisions ([1517d96](https://github.com/microvac-ai/microvac/commit/1517d968efa69cfed5be5a73e1ec858d1974a8a8))
* **microvac:** manage a plugin's lifecycle from its detail page ([fc88865](https://github.com/microvac-ai/microvac/commit/fc88865e82415c06ec4770bb9f6df9137dea8be7))
* **microvac:** marketplace sources in microvac.yml, listings and update checks ([f1db815](https://github.com/microvac-ai/microvac/commit/f1db8154d7fd5b848cf53b0a6f707440edca8967))
* **microvac:** Marketplace tab with one-click install behind a trust popup ([77a76a6](https://github.com/microvac-ai/microvac/commit/77a76a69298259d7ef5ef9a7877d599949501b08))
* **microvac:** name the pending question in the awaiting-answer block reason ([7e3ba4e](https://github.com/microvac-ai/microvac/commit/7e3ba4e432219814184f830780d1b1d04a787c95))
* **microvac:** open the question's card from a push notification ([cda4523](https://github.com/microvac-ai/microvac/commit/cda45230a20afb1eaf82e5d09f18b2864edb7cae))
* **microvac:** route /blocked to the page a plugin provides, else the Inbox Blocked tab ([ee7e947](https://github.com/microvac-ai/microvac/commit/ee7e947c697f55b919bb4122713cd0519e4ab77e))
* **microvac:** start new instances with the Blocked page ([e81ea77](https://github.com/microvac-ai/microvac/commit/e81ea7716dbd1057c6999c283ad29d2a20dfed62))
* **microvac:** start new instances with the decisions-classic plugin ([a54717e](https://github.com/microvac-ai/microvac/commit/a54717e2d275748e97565cdc4bf1f219a938222e))
* **microvac:** start new instances with the native Decisions page ([0c21867](https://github.com/microvac-ai/microvac/commit/0c21867ec1c332bf8bc47c434189778c6264d07d))
* **microvac:** state the trust level of a reviewed package, official Microvac only with microvac-ai provenance ([163c335](https://github.com/microvac-ai/microvac/commit/163c335fb153c9f444347d416012bb454fbff491))
* **microvac:** unified Installed list with trust levels and plugin detail page ([d316531](https://github.com/microvac-ai/microvac/commit/d316531cc52aa0b4ce22882630b97f57de83ca2a))

# [0.1.0-rc.11](https://github.com/microvac-ai/microvac/compare/microvac-v0.1.0-rc.10...microvac-v0.1.0-rc.11) (2026-12-02)


### Bug Fixes

* **microvac:** log page plugin failures with a constant format ([6456465](https://github.com/microvac-ai/microvac/commit/645646532603466df9f386c4b39b9d6db53a641b))
* **microvac:** match user-facing text without building regexes at runtime ([25ea383](https://github.com/microvac-ai/microvac/commit/25ea3838adbd482a92f3fff0557a907cdc072403))


### Features

* **microvac:** build plugin client faces with esbuild ([56090c0](https://github.com/microvac-ai/microvac/commit/56090c0fc9a39689948270e62cf0f73d7c56663c))
* **microvac:** give client plugins the versioned Microvac UI module ([7288dec](https://github.com/microvac-ai/microvac/commit/7288decfa9d8368da472fa203b77490b84f7da98))
* **microvac:** let plugins provide pages and their navigation counts ([fcb95cf](https://github.com/microvac-ai/microvac/commit/fcb95cf868f4b4eeb03d2458677c1cb7e4d1bd3e))
* **microvac:** relabel connector catalog and unify Settings > Plugins entry ([8eba666](https://github.com/microvac-ai/microvac/commit/8eba6662cc1b4e24cbd3b789f6f2433d0e37b0d1))
* **microvac:** show why a plugin's client face did not start ([45aa8ef](https://github.com/microvac-ai/microvac/commit/45aa8efaae01d761dbb5e8ca1351ae2d4d741cb2))

# [0.1.0-rc.10](https://github.com/microvac-ai/microvac/compare/microvac-v0.1.0-rc.9...microvac-v0.1.0-rc.10) (2026-12-02)


### Features

* **ui:** give Microvac a 70s sci-fi planet icon ([bb722cd](https://github.com/microvac-ai/microvac/commit/bb722cdc6b6af46e5c00d282dd25dc7b996ccad6))
* **ui:** recolour the constellation icon with the Baldur palette ([93d14b6](https://github.com/microvac-ai/microvac/commit/93d14b68981f97bd4a889c9ec0f58ce691b60a0c))
* **ui:** redraw the icon as a constellation of orbiting planets ([0210531](https://github.com/microvac-ai/microvac/commit/021053113d086f103dd9d3435c2f0f7ac114c140))

# [0.1.0-rc.9](https://github.com/microvac-ai/microvac/compare/microvac-v0.1.0-rc.8...microvac-v0.1.0-rc.9) (2026-12-02)


### Bug Fixes

* **server:** keep an idle server quiet with push notifications ([b42c6e0](https://github.com/microvac-ai/microvac/commit/b42c6e0fc7a35a8ca85eee43e8706de085bf80b0))


### Features

* **server:** push notifications plugin for block reasons ([c553d4c](https://github.com/microvac-ai/microvac/commit/c553d4ccdc97b97ae120f3a1b901f14d53f17a92))
* **server:** web push encryption and VAPID on node crypto ([0e2d4c9](https://github.com/microvac-ai/microvac/commit/0e2d4c902cb88afb1113ad2ca39e5d6769106341))
* **ui:** turn push notifications on from the profile settings ([b88bc55](https://github.com/microvac-ai/microvac/commit/b88bc55ad6c30ab97d1866e3ec89f24617b65d99))

# [0.1.0-rc.8](https://github.com/microvac-ai/microvac/compare/microvac-v0.1.0-rc.7...microvac-v0.1.0-rc.8) (2026-12-02)


### Features

* **server:** add an entry to microvac.yml from the plugin settings ([1c482c6](https://github.com/microvac-ai/microvac/commit/1c482c6d0a6abd39961b1b3c4a7cc805726c7815))
* **server:** install a Cordis plugin from npm after admin review ([c9c3426](https://github.com/microvac-ai/microvac/commit/c9c342613edd3cd06080a71dde5ddcd0298bddfa))
* **ui:** review and install a Cordis plugin from the settings page ([899d5c3](https://github.com/microvac-ai/microvac/commit/899d5c3daef5c27b84e06803995850d70c5cc95e))

# [0.1.0-rc.7](https://github.com/microvac-ai/microvac/compare/microvac-v0.1.0-rc.6...microvac-v0.1.0-rc.7) (2026-12-02)


### Features

* **server:** block reason registry with three default reasons ([a0aaf53](https://github.com/microvac-ai/microvac/commit/a0aaf536323fa94eddd19a7879315cdacd6e0ce3))
* **shared:** derived block reason on issue reads ([d8dda08](https://github.com/microvac-ai/microvac/commit/d8dda08960ddd914ce47959e6f3712400ddf0a04))
* **ui:** group and filter Needs You by category ([f7e91a6](https://github.com/microvac-ai/microvac/commit/f7e91a6aa613a055b172958562d786b9a53792c5))
* **ui:** show and filter tasks by block reason ([b217a18](https://github.com/microvac-ai/microvac/commit/b217a180d47e4145f1d3ebcfbab476a3c517db2c))

# [0.1.0-rc.6](https://github.com/microvac-ai/microvac/compare/microvac-v0.1.0-rc.5...microvac-v0.1.0-rc.6) (2026-12-02)


### Bug Fixes

* **adapter-utils:** export the run settings catalog type ([3b984a9](https://github.com/microvac-ai/microvac/commit/3b984a9747a27cb88275eefe7c1bb5b783ec7b2f))


### Features

* **adapters:** let an adapter declare its run settings catalog, starting with Hermes ([fc1eb85](https://github.com/microvac-ai/microvac/commit/fc1eb8528dc04215da2c2a6125bd4353f34b480a))
* **hermes:** expose the adapter package as a Cordis plugin ([4b44196](https://github.com/microvac-ai/microvac/commit/4b44196813a104d8ae660166f395687fc48939a0))
* **hermes:** pass the run's reasoning effort as --reasoning ([415b971](https://github.com/microvac-ai/microvac/commit/415b971a9e18e0599b4da49cf580c9fe30547b75))
* **server:** drop run settings when an issue moves to another adapter ([0c3ed0e](https://github.com/microvac-ai/microvac/commit/0c3ed0eeec6520f0db616f38ed858c2ef0917b85))
* **server:** load the Hermes adapter package as the first extracted Cordis plugin ([b0ffa6b](https://github.com/microvac-ai/microvac/commit/b0ffa6bce20fd78d0530c3de29b50c17f89f479f))
* **server:** merge run settings through one module and record them on the run ([9db093a](https://github.com/microvac-ai/microvac/commit/9db093a57fd0213682af3bdbd06e6d9a5cb40acb))
* **ui:** build Hermes run settings pickers from the adapter's catalog and show them on the run ([702f388](https://github.com/microvac-ai/microvac/commit/702f3884b5cf205f9bdf86712b00cb4ef9162136))

# [0.1.0-rc.5](https://github.com/microvac-ai/microvac/compare/microvac-v0.1.0-rc.4...microvac-v0.1.0-rc.5) (2026-12-01)


### Bug Fixes

* **server:** keep Cordis plugin configs out of HTTP logs ([ce26d61](https://github.com/microvac-ai/microvac/commit/ce26d611fd59b9b5a57bd7cd92c3fa5e2236f737))


### Features

* **server:** describe a Cordis plugin's config schema as a form tree ([5ee1055](https://github.com/microvac-ai/microvac/commit/5ee1055438f5f2a293684b4acf30c3695dbb4e27))
* **server:** read and write plugin configs in microvac.yml with hot reload ([16974dc](https://github.com/microvac-ai/microvac/commit/16974dc032d577dafeca44408edbb0094d626f24))
* **server:** serve Cordis plugin settings to instance admins ([65e31af](https://github.com/microvac-ai/microvac/commit/65e31af84bf8014e0bf5e53c3c07a53a409b2e43))
* **ui:** add the Cordis plugins settings screen ([5acd54c](https://github.com/microvac-ai/microvac/commit/5acd54cfa269b18eaccb4439a7c8c431daded07a))
* **ui:** host Microvac slots next to Paperclip slot types ([037c1b9](https://github.com/microvac-ai/microvac/commit/037c1b9fc657bdde04379367e6a23a89c90af3f8))

# [0.1.0-rc.4](https://github.com/microvac-ai/microvac/compare/microvac-v0.1.0-rc.3...microvac-v0.1.0-rc.4) (2026-12-01)


### Bug Fixes

* **ui:** load client plugin bundles from the site root on deep routes ([96169ef](https://github.com/microvac-ai/microvac/commit/96169efaf020a3d6f08e1390af606480e9c32fd9))
* **ui:** log hook handler failures with a constant message ([78b0edd](https://github.com/microvac-ai/microvac/commit/78b0eddb10211e210f4c0d1580e48bf6080482ca))


### Features

* add the issue-defaults plugin, which starts new issues unassigned ([2b49ac2](https://github.com/microvac-ai/microvac/commit/2b49ac286435d305e556d0de4fcdc46a13861d21))
* apply the default assignee hook and render the shell for signed-in users as the owner ([adc2355](https://github.com/microvac-ai/microvac/commit/adc2355de9a679637c9ef7661ab8b1e39761a346))
* **server:** mount microvac.yml under the loader and resolve the bundled plugins from the server package ([a13e8d8](https://github.com/microvac-ai/microvac/commit/a13e8d870373cb56452ee7e75d8a1cc27c7d11f0))
* **ui:** give client plugins synchronous UI hook points ([c90f73a](https://github.com/microvac-ai/microvac/commit/c90f73a2c762bc4cf585faddf7469fbb0262546c))

# [0.1.0-rc.3](https://github.com/microvac-ai/microvac/compare/microvac-v0.1.0-rc.2...microvac-v0.1.0-rc.3) (2026-12-01)


### Bug Fixes

* **server:** serialize injected script sources as URLs instead of escaping them by hand ([f67eaff](https://github.com/microvac-ai/microvac/commit/f67eaff5e5532e61e538f07918582fdb6012899d))
* **ui:** never serve client plugin bundles from the service worker cache ([9837226](https://github.com/microvac-ai/microvac/commit/9837226f578d00f02ee92339fc3d69defdd36551))


### Features

* **server:** serve client plugins under /plugins through the web carrier ([2128e8c](https://github.com/microvac-ai/microvac/commit/2128e8cf1e67a4d80726ddb54477f673a87e5626))
* **ui:** boot the browser kernel from the served client plugins ([9d4c8f0](https://github.com/microvac-ai/microvac/commit/9d4c8f057c8746575a94ede3fa4137ecad0c01e4))
* **ui:** render Paperclip slot outlets through the kernel slot registry ([b720ce5](https://github.com/microvac-ai/microvac/commit/b720ce5f853eb5c6afdc9ee07966060dc4569dc0))

# [0.1.0-rc.2](https://github.com/microvac-ai/microvac/compare/microvac-v0.1.0-rc.1...microvac-v0.1.0-rc.2) (2026-12-01)


### Features

* **server:** add the kernel hook registry ([c883e51](https://github.com/microvac-ai/microvac/commit/c883e514ac8f8deb71fa094a60fb1c8898a81e68))
* **server:** boot Paperclip as the legacy plugin of a Cordis kernel ([a88c24d](https://github.com/microvac-ai/microvac/commit/a88c24dac154d91cd7165ec14cc67568e42d6cb6))
* **server:** start the server through the Microvac kernel ([7a47dd2](https://github.com/microvac-ai/microvac/commit/7a47dd2f7b556ec14417b52109ac86ed638583e4))

# [0.1.0-rc.1](https://github.com/microvac-ai/microvac/compare/microvac-v0.0.1-rc.5...microvac-v0.1.0-rc.1) (2026-12-01)


### Features

* **release:** rename published packages to the [@microvac](https://github.com/microvac) scope ([2b5c08e](https://github.com/microvac-ai/microvac/commit/2b5c08e1475956c30ddd0df28ce66bb3670dc588))
* **ui:** name the PWA manifest and HTML shell Microvac ([de69196](https://github.com/microvac-ai/microvac/commit/de69196581691747e807f08ca210756325e87cb1))
* **ui:** rebrand user-facing text to Microvac at build time ([0df12a1](https://github.com/microvac-ai/microvac/commit/0df12a12a7ccab2e32327bb7f36656558209f589))
* **ui:** ship Microvac app icons ([bdcd0bc](https://github.com/microvac-ai/microvac/commit/bdcd0bc80ce570e36de3996e423034aabdcc8a9f))

## [0.0.1-rc.5](https://github.com/microvac-ai/microvac/compare/microvac-v0.0.1-rc.4...microvac-v0.0.1-rc.5) (2026-12-01)


### Bug Fixes

* **typecheck:** cap TypeScript 7 checkers at 2 in the base tsconfig ([bf1c691](https://github.com/microvac-ai/microvac/commit/bf1c691f8cc893c32343847520291ae792f13081))

## [0.0.1-rc.4](https://github.com/microvac-ai/microvac/compare/microvac-v0.0.1-rc.3...microvac-v0.0.1-rc.4) (2026-12-01)


### Bug Fixes

* **ci:** run the full suite on current Node 24 and skip tests that need removed infrastructure ([85cb2c1](https://github.com/microvac-ai/microvac/commit/85cb2c14927952360aa48a07a8ab166be9be596a))

## [0.0.1-rc.3](https://github.com/microvac-ai/microvac/compare/microvac-v0.0.1-rc.2...microvac-v0.0.1-rc.3) (2026-12-01)


### Bug Fixes

* **ci:** build the workspace packages tests import before the shards run ([b5d0e90](https://github.com/microvac-ai/microvac/commit/b5d0e9005ad314dff6f1f9c240d77e313595c46f))

## [0.0.1-rc.2](https://github.com/microvac-ai/microvac/compare/microvac-v0.0.1-rc.1...microvac-v0.0.1-rc.2) (2026-12-01)


### Bug Fixes

* **ci:** shard the related tests over eight runners ([f277cf0](https://github.com/microvac-ai/microvac/commit/f277cf0735935e01340612d3435541c9ceeaf88b)), closes [#2](https://github.com/microvac-ai/microvac/issues/2)

## [0.0.1-rc.1](https://github.com/microvac-ai/microvac/compare/microvac-v0.0.0...microvac-v0.0.1-rc.1) (2026-12-01)


### Bug Fixes

* **ci:** keep release notes out of the release commit message ([8a7b575](https://github.com/microvac-ai/microvac/commit/8a7b57554091b8455d9d5daf8ccecec9e95d6e27))
