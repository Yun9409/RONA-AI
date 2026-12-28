# 윤서연 (OC) 외형·의상 상세 프롬프트 시트 (Lana Studio 직접 생성용)

> 본 문서는 **윤서연 (`char-seoyeon-01`)**의 기본 프로필·표정 10종·상황 6종(총 **17종**)을 **Lana Studio**에서 직접 생성해 교체할 수 있도록 정리한 기준 시트입니다.  
> 모든 프롬프트는 `RONA-AI/src/data/defaultSeoyeonPack.ts` 설정과 `RONA-AI/public/assets/defaults/char-seoyeon/` 실제 파일명 기준으로 작성되었습니다.

---

## 1. Lana Studio 생성·교체 가이드

| 항목 | 권장 설정 |
| :--- | :--- |
| **프로필 (`avatar.webp`)** | `1024 × 1024` (1:1 정사각형, 상반신/흉상 중앙 구도) |
| **표정 10종 (`expr_*.webp`)** | `896 × 1152` (세로형) 또는 `1024 × 1024` (1:1), 17종 중 **표정 10종은 같은 시드·같은 의상·같은 배경** 권장 |
| **상황 6종 (`scene_*.webp`)** | `1152 × 896` 또는 `1216 × 832` (가로형 영화 스틸 구도) |
| **일관성 유지 팁** | 1) 먼저 `avatar.webp` 또는 `expr_neutral.webp`를 생성해 마음에 드는 **시드(Seed)**를 고정합니다.<br>2) 같은 화풍 모델·샘플러·스텝·CFG를 유지한 채 **표정/상황 블록만 교체**합니다.<br>3) 가능하면 **IP-Adapter / Reference 이미지**로 확정된 `avatar.webp`를 참조 입력합니다. |
| **저장 포맷·교체 경로** | WebP 변환 후 `RONA-AI/public/assets/defaults/char-seoyeon/<파일명>.webp` 덮어쓰기 |

---

## 2. 일관성 고정 베이스 프롬프트 (공통)

모든 컷 생성 시 **반드시 맨 앞에 고정**해서 붙여넣습니다.

### 2-1. 캐릭터 고정 외형 (Positive Base)
```text
masterpiece, best quality, highres, modern anime film style, makoto shinkai and kyoto animation inspired clean cel shading, soft cinematic lighting, clean delicate lineart, rich atmospheric depth,
1girl, solo, Yoon Seoyeon, 19yo Korean high school girl, slender natural teenage build, fair warm ivory skin with subtle healthy blush, friendly soft oval face, gentle expressive almond eyes, warm hazel-brown eyes with soft golden amber reflection, thin natural brown eyebrows,
warm chestnut-brown shoulder-length layered bob hair, light wispy airy bangs, soft inward-curling hair ends brushing shoulders, small pastel sky-blue matte hair clip pinned on her left temple (viewer's right)
```

> **체크포인트**:
> - **헤어핀 위치 고정**: 서연의 **왼쪽 관자놀이**(정면 기준 화면 오른쪽)에 **하늘색 작은 헤어핀**이 핵심 식별 포인트입니다.
> - **눈동자 색**: 호박빛이 도는 따뜻한 갈색(`warm hazel-brown eyes, subtle golden amber highlight`).
> - **화풍**: 과장된 글로시·3D 렌더링·과도한 SD 네온 발광 대신 맑고 부드러운 극장판 애니메이션 필름 톤.

### 2-2. 공통 네거티브 프롬프트 (Negative)
```text
lowres, worst quality, bad quality, jpeg artifacts, blurry, out of focus, bad anatomy, bad proportions, bad hands, extra fingers, missing fingers, fused fingers, deformed face, asymmetrical eyes, cross-eyed, doll-like skin, overly glossy plastic skin, photorealistic, 3d render, monochrome, greyscale, heavy dark shadows, chibi, toddler, mature woman, overly revealing clothes, nsfw, cleavage, extra hair clip, hair clip on both sides, long waist-length hair, twintails, ponytail, blonde hair, black hair, blue eyes, red eyes, glasses, watermark, signature, text, logo, speech bubble, frame, border, multiple girls, 2girls, crowd focus
```

> **참고**: `scene_commute`·`scene_cafe` 등 뒤 배경에 소품(캔음료·카메라)이 나올 때 손가락이 뭉개지면 `mutated hands, poorly drawn hands`를 추가하세요.

---

## 3. 의상 바리에이션 세트 (복붙 블록)

`{OUTFIT}` 자리에 아래 의상 블록 중 하나를 그대로 넣어 사용합니다.

### Set A. 학교/작업복 — 해빛고 봄·가을 교복 · 크림 가디건 *(기본/표정 10종 권장)*
```text
cream knit open cardigan with wooden buttons over crisp white collared school blouse, slim dark navy ribbon tie at collar, neat navy pleated school skirt, subtle fabric folds, small off-white canvas shoulder bag strap across shoulder
```

### Set B. 기본 일상복 — 주말 바닷가 산책 사복
```text
soft pastel sky-blue relaxed cotton button-up shirt worn open over simple white crew-neck t-shirt, light washed denim midi skirt, vintage silver 35mm film camera hanging from thin brown leather neck strap, clean white canvas sneakers
```

### Set C. 외출복 1 — 물결 다방 카페 · 늦봄 나들이
```text
warm oatmeal ribbed knit pullover over white shirt collar peek, muted beige cotton A-line skirt, small brown leather crossbody satchel, delicate silver wristwatch, soft natural everyday Korean casual style
```

### Set D. 외출복 2 — 저녁 방파제 · 편의점 산책 후드·자켓
```text
light charcoal zip-up lightweight windbreaker worn half-open over soft cream sweatshirt, comfortable navy jogger or dark straight denim pants, carrying small translucent convenience store plastic bag around wrist
```

### Set E. 외출복 3 — 장마철 소나기 등하교 (교복 + 레인 레이어)
```text
cream knit cardigan over white collared school blouse, slim navy ribbon tie, navy pleated skirt, slightly damp shoulder hem, holding clear vinyl dome umbrella handle, light rain droplets clinging to fabric edge
```

---

## 4. 등록 에셋 17종 파일명 매핑표

| # | 구분 | 파일명 | 코드 키 (`defaultSeoyeonPack.ts`) | 권장 비율 | 권장 의상 |
| :---: | :--- | :--- | :--- | :---: | :---: |
| 1 | 프로필 | `avatar.webp` | `SEOYEON_ASSET_PATHS.avatar` | 1:1 | Set A (교복) |
| 2 | 표정 | `expr_neutral.webp` | `expressions.neutral` (기본 · 평온) | 1:1 / 3:4 | Set A (교복) |
| 3 | 표정 | `expr_happy.webp` | `expressions.happy` (기쁨 · 미소) | 1:1 / 3:4 | Set A (교복) |
| 4 | 표정 | `expr_laugh.webp` | `expressions.laugh` (환한 웃음) | 1:1 / 3:4 | Set A (교복) |
| 5 | 표정 | `expr_shy.webp` | `expressions.shy` (수줍음 · 홍조) | 1:1 / 3:4 | Set A (교복) |
| 6 | 표정 | `expr_surprised.webp` | `expressions.surprised` (놀람 · 당황) | 1:1 / 3:4 | Set A (교복) |
| 7 | 표정 | `expr_angry.webp` | `expressions.angry` (삐짐 · 토라짐) | 1:1 / 3:4 | Set A (교복) |
| 8 | 표정 | `expr_fear.webp` | `expressions.fear` (걱정 · 근심) | 1:1 / 3:4 | Set A (교복) |
| 9 | 표정 | `expr_sleepy.webp` | `expressions.sleepy` (피곤 · 나른함) | 1:1 / 3:4 | Set A (교복) |
| 10 | 표정 | `expr_love.webp` | `expressions.love` (설렘 · 다정함) | 1:1 / 3:4 | Set A (교복) |
| 11 | 표정 | `expr_teasing.webp` | `expressions.teasing` (장난 · 윙크) | 1:1 / 3:4 | Set A (교복) |
| 12 | 상황 | `scene_commute.webp` | `scenes.commute` (등하굣길 108계단 노을) | 4:3 / 3:2 | Set A (교복) |
| 13 | 상황 | `scene_cafe.webp` | `scenes.cafe` (방과 후 물결 다방) | 4:3 / 3:2 | Set A 또는 Set C |
| 14 | 상황 | `scene_rain_umbrella.webp` | `scenes.rainUmbrella` (비 오는 날 투명 우산) | 4:3 / 3:2 | Set E (교복+우산) |
| 15 | 상황 | `scene_night_walk.webp` | `scenes.nightWalk` (등대 방파제 밤 산책) | 4:3 / 3:2 | Set D 또는 Set B |
| 16 | 상황 | `scene_alley_home.webp` | `scenes.alleyHome` (가로등 켜진 집 앞 골목) | 4:3 / 3:2 | Set D 또는 Set A |
| 17 | 상황 | `scene_classroom_window.webp` | `scenes.classroomWindow` (오후 햇살 교실 창가) | 4:3 / 3:2 | Set A (교복) |

---

## 5. 에셋 17종 복붙용 상세 프롬프트

> 사용법: **[2-1 베이스 프롬프트]** + **[의상 Set]** + 아래 각 항목의 **추가 프롬프트**를 이어 붙여 사용하세요.

### 5-1. 기본 프로필 (1종)

#### #01 `avatar.webp` — 기본 프로필 *(Set A)*
```text
[BASE] + [Set A] +
upper body portrait, slightly angled three-quarter view, looking gently at viewer, warm natural smile, relaxed shoulders, soft coastal breeze slightly lifting chestnut layered hair ends, softly blurred sunlit Korean hillside alley and distant sparkling blue ocean under clear late-spring sky, golden afternoon rim light on hair, shallow depth of field, centered composition suitable for circular avatar crop
```

---

### 5-2. 표정 10종 (`expr_*.webp`) — 동일 시드·동일 배경 권장 *(Set A)*

> 표정 10종 공통 배경 구도:  
> `bust-up portrait, straight front-facing three-quarter angle, consistent framing centered on face and shoulders, softly blurred bright sunlit sky-blue coastal hillside background with subtle bokeh, clean natural daylight`

#### #02 `expr_neutral.webp` — 기본 · 평온
```text
[BASE] + [Set A] +
bust-up portrait, centered framing, calm neutral expression, soft relaxed closed-mouth faint smile, steady gentle eye contact with viewer, composed relaxed posture, softly blurred bright sunlit coastal daylight background, clean natural anime film lighting
```

#### #03 `expr_happy.webp` — 기쁨 · 미소
```text
[BASE] + [Set A] +
bust-up portrait, centered framing, happy warm genuine smile, slightly upturned eyes curving softly, open-mouth gentle cheerful grin, warm rosy cheeks, bright joyful aura, softly blurred bright sunlit coastal daylight background, dappled sunlight highlights
```

#### #04 `expr_laugh.webp` — 환한 웃음
```text
[BASE] + [Set A] +
bust-up portrait, centered framing, laughing brightly out loud, closed happy smiling crescent eyes, wide cheerful open smile, slight head tilt, shoulders lifted lightly in laughter, one hand loosely near mouth or collarbone, softly blurred bright sunlit coastal daylight background
```

#### #05 `expr_shy.webp` — 수줍음 · 홍조
```text
[BASE] + [Set A] +
bust-up portrait, centered framing, shy flustered blushing expression, red-pink blush across cheeks and ear tips, eyes glancing slightly sideways away from viewer, small bashful parted mouth, fingers gently touching front bang hair tip near left temple clip, softly blurred bright sunlit coastal daylight background
```

#### #06 `expr_surprised.webp` — 놀람 · 당황
```text
[BASE] + [Set A] +
bust-up portrait, centered framing, surprised startled expression, wide open hazel eyes with small highlights, raised eyebrows, small "o" shaped parted mouth, faint startled blush, leaning back slightly, hair tips fluttering from quick movement, softly blurred bright sunlit coastal daylight background
```

#### #07 `expr_angry.webp` — 삐짐 · 토라짐
```text
[BASE] + [Set A] +
bust-up portrait, centered framing, cute pouting annoyed sulking expression, slightly puffed cheeks, furrowed eyebrows, narrow displeased side-glance eyes, small frowning pout mouth, arms partially crossed or shoulders turned slightly aside, softly blurred bright sunlit coastal daylight background
```

#### #08 `expr_fear.webp` — 걱정 · 근심
```text
[BASE] + [Set A] +
bust-up portrait, centered framing, worried anxious troubled expression, softly knitted upward-angled inner eyebrows, glistening slightly hesitant hazel eyes looking gently toward viewer, pressed slight frown mouth, hand resting nervously near cardigan lapel, slightly cooler overcast soft daylight on blurred coastal background
```

#### #09 `expr_sleepy.webp` — 피곤 · 나른함
```text
[BASE] + [Set A] +
bust-up portrait, centered framing, sleepy drowsy tired expression, half-lidded heavy warm hazel eyes, soft relaxed parted lips mid-sigh, head tilted resting lightly toward one shoulder, loose slightly tousled wispy bangs, warm mellow late-afternoon light on blurred coastal background
```

#### #10 `expr_love.webp` — 설렘 · 다정함
```text
[BASE] + [Set A] +
bust-up portrait, centered framing, affectionate tender smitten expression, soft dewy sparkling hazel-brown eyes gazing lovingly at viewer, warm gentle pink blush spread across cheeks, sweet heartfelt closed smile, subtle warm golden lens bokeh and sunlit halo around hair, softly blurred bright sunlit coastal daylight background
```

#### #11 `expr_teasing.webp` — 장난 · 윙크
```text
[BASE] + [Set A] +
bust-up portrait, centered framing, playful teasing mischievous expression, crisp wink with one eye closed and the other hazel eye sparkling brightly, one eyebrow slightly raised, cheeky crooked grin, slight playful head tilt leaning slightly forward, softly blurred bright sunlit coastal daylight background
```

---

### 5-3. 상황 6종 (`scene_*.webp`) — 해빛동 영화 스틸 구도

#### #12 `scene_commute.webp` — 등하굣길 108계단 노을 *(Set A)*
```text
[BASE] + [Set A] +
cinematic medium-wide shot, Korean seaside hillside stone staircase with weathered metal railing (108 steps), red brick houses and blue harbor ocean far below, glowing orange-coral sunset sky with drifting clouds, Seoyeon leaning casually against railing turning back toward viewer with a bright welcoming smile, holding two chilled pastel peach canned drinks with tiny condensation droplets, wind sweeping chestnut layered hair gently across her face, warm golden hour backlight, nostalgic anime movie still
```

#### #13 `scene_cafe.webp` — 방과 후 단골 카페 물결 다방 *(Set A 또는 Set C)*
```text
[BASE] + [Set C] +
cinematic medium shot, cozy retro Korean coastal LP drip cafe interior near wooden window seat, sheer white lace curtains billowing gently with afternoon ocean light, open study notebook, vintage silver 35mm film camera, tall glass of half-melted iced peach tea on warm wooden table, vinyl record turntable dimly visible in background, Seoyeon resting cheek on palm looking up caught lightly dozing then blinking awake with soft flustered blush, warm golden sunlight beams and dust motes
```

#### #14 `scene_rain_umbrella.webp` — 비 오는 날 투명 우산 *(Set E)*
```text
[BASE] + [Set E] +
cinematic medium shot, sudden early summer rain shower outside school entrance stone wall alley, lush blue hydrangeas glistening wet along brick wall, rain ripples on damp asphalt, Seoyeon standing close holding open clear vinyl dome umbrella tilted slightly toward viewer's side, her right cardigan shoulder lightly speckled with raindrops, gentle amused smile looking right at viewer through misty rainlight, cool soft slate-blue overcast lighting with warm reflection highlights
```

#### #15 `scene_night_walk.webp` — 등대 방파제 밤 산책 *(Set D 또는 Set B)*
```text
[BASE] + [Set D] +
cinematic medium-wide shot, quiet Korean harbor breakwater pier walkway at night, small red-and-white coastal lighthouse glowing in distance, dark gently rippling sea reflecting warm yellow streetlamp trails and far harbor town lights, cool night sea breeze lifting Seoyeon's bangs and cardigan edges, standing near pier edge looking softly sideways toward viewer with calm intimate smile, serene blue-hour indigo sky and crisp cinema bokeh
```

#### #16 `scene_alley_home.webp` — 가로등 켜진 집 앞 골목 *(Set D 또는 Set A)*
```text
[BASE] + [Set D] +
cinematic medium shot, cozy quiet Korean residential red-brick alley at evening, warm amber streetlamps illuminating twin neighboring house gates and low tiled stone wall, evening sky fading twilight blue, Seoyeon leaning lightly against wall near gate holding up a warm canned cocoa with teasing warm eye-smile waving softly at viewer, translucent convenience store bag hooked casually around her wrist, nostalgic slice-of-life film atmosphere
```

#### #17 `scene_classroom_window.webp` — 오후 햇살 교실 창가 *(Set A)*
```text
[BASE] + [Set A] +
cinematic medium shot, second-floor south-facing Korean public high school classroom beside wide sliding windows, white sheer curtains billowing inward on sea breeze, sparkling distant ocean horizon visible outside over schoolyard, warm wooden desk with pencil case and open textbook, Seoyeon seated by window chin propped lazily on hand gazing back toward viewer with relaxed sunlit smile, diagonal golden 4th-period afternoon sunbeams across floorboards, floating chalk dust bokeh
```

---

## 6. 생성 후 점검 체크리스트

- [ ] 17종 모두 **왼쪽 관자놀이(화면 오른쪽) 하늘색 헤어핀 1개**만 일관되게 들어갔는가?
- [ ] 머리 길이가 허리까지 길어지지 않고 **어깨 길이 레이어드 단발 + 가벼운 앞머리**로 통일되었는가?
- [ ] 눈동자 색이 **호박빛 갈색**으로 통일되었는가?
- [ ] `expr_*.webp` 10종의 **얼굴 크기와 눈높이**가 전환 시 튀지 않게 정렬되었는가?
- [ ] `avatar.webp`를 원형 크롭했을 때 얼굴과 헤어핀이 잘리지 않고 중앙에 들어오는가?
- [ ] WebP 저장 시 품질 `82~88` 권장(현재 파일당 표정 약 44KB / 상황 약 70~112KB 수준).
