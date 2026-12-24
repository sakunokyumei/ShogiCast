# ShogiCast Model Protocol v1 (`shogicast/v1`)

ShogiCast を「インターフェース（盤面・再生・演出UI）」、別リポジトリやローカルプロセスを「モデル（思考エンジン・LLM解説・音声合成）」として分離接続するための標準 HTTP プロトコルです。Ollama や LM Studio のような感覚で、公開 Web アプリ（`https://sakunokyumei.github.io/ShogiCast/`）からも自分のローカルモデルを呼び出せます（Windows では [ModelServer.cmd](../ModelServer.cmd) または `npm run model:server` でリファレンスハブをすぐ起動できます）。

---

## 1. 全体構成とセキュリティ要件

- **待ち受けアドレス**: 必ずループバック（`127.0.0.1` / `localhost` / `[::1]`）のみで待ち受け、LAN へ公開しないでください。ShogiCast ブラウザ側も `http://` のループバック以外への接続を拒否します。
- **Host 検証**: `Host` ヘッダーが `127.0.0.1:<port>` / `localhost:<port>` / `[::1]:<port>` に一致しないリクエストは HTTP `403` で拒否してください（DNS リバインディング対策）。
- **Origin 制限と CORS / Private Network Access (PNA)**:
  - `Origin` ヘッダーがある場合は許可リスト（`https://sakunokyumei.github.io` および `http://127.0.0.1:*` / `http://localhost:*` / `http://[::1]:*` 等）に一致するもののみ許可し、それ以外は HTTP `403` を返します。`file://` 由来の `Origin: null` は既定で拒否してください。
  - Chrome / Edge で HTTPS ページ（GitHub Pages 等）から `http://127.0.0.1` へ接続するため、プリフライト（`OPTIONS`）および各レスポンスに以下を返します：
    - `Access-Control-Allow-Origin: <許可されたOrigin>`
    - `Vary: Origin`
    - `Access-Control-Allow-Methods: GET, POST, OPTIONS`
    - `Access-Control-Allow-Headers: Content-Type`
    - リクエストに `Access-Control-Request-Private-Network: true` がある場合、`Access-Control-Allow-Private-Network: true`
  - `OPTIONS` プリフライトは HTTP `204` を返します。

---

## 2. エンドポイント仕様

### `GET /v1/models` — モデル一覧の取得

サーバーが提供するモデルと機能（`capabilities`）を返します。

```json
{
  "protocol": "shogicast/v1",
  "server": { "name": "My ShogiCast Model Server", "version": "1.0.0" },
  "models": [
    {
      "id": "my-engine-v1",
      "name": "自作エンジン v1",
      "capabilities": ["engine"],
      "description": "カスタム探索エンジン"
    },
    {
      "id": "ollama:qwen2.5:7b",
      "name": "Ollama · qwen2.5:7b",
      "capabilities": ["commentary"]
    },
    {
      "id": "custom-tts",
      "name": "ローカル音声",
      "capabilities": ["tts"],
      "voices": [
        { "id": "M2", "name": "解説", "role": "commentator" },
        { "id": "F1", "name": "聞き手", "role": "listener" }
      ]
    }
  ]
}
```

### `POST /v1/engine/analyze` — 1局面の即時評価

**リクエスト**:

```json
{
  "model": "my-engine-v1",
  "sfen": "lnsgkgsnl/1r5b1/ppppppppp/9/9/9/PPPPPPPPP/1B5R1/LNSGKGSNL b - 1",
  "usi": "7g7f"
}
```

**レスポンス（最小形式で可）**:

ShogiCast 本体が `sfen` と USI 手順から日本語棋譜表記（`bestText`、`bestReply`、`reply` 等）を自動補完するため、外部モデルは最小限のフィールドだけ返しても動作します。

```json
{
  "score": 120,
  "best": "7g7f",
  "pv": ["7g7f", "3c3d", "2g2f"],
  "loss": 0,
  "mate": false
}
```

- `score`: **先手視点**の評価値（歩 = 100点、後手有利はマイナス）。
- `best`: 着手前局面 `sfen` における最善手（USI）。
- `pv`（または `bestLine`）: USI の読み筋配列。
- 任意フィールド: `actualLine`, `loss`, `mate`（`boolean | number`）, `actualMateDistance`, `bestMateDistance`, `missedMate`, `allowsMate`, `forcedThree`, `bestText`, `bestReply`, `reply`, `replyUsi`。

### `POST /v1/engine/deep-search` — 深読み探索（ストリーミング）

**リクエスト**:

```json
{
  "model": "my-engine-v1",
  "sfen": "lnsgkgsnl/1r5b1/ppppppppp/9/9/9/PPPPPPPPP/1B5R1/LNSGKGSNL b - 1",
  "usi": "7g7f",
  "budgetMs": 5000
}
```

**レスポンス**:
- `application/x-ndjson`（1行1JSON）、`text/event-stream`（`data: {...}\n\n`）、または単一 `application/json` のいずれにも対応しています。
- ストリーミング時は深さごとの途中結果を逐次送信してください。クライアントの中断（`AbortController`）による切断時は探索を中止してください。

```json
{"depth":6,"nodes":42100,"elapsed":310,"score":135,"loss":0,"best":"7g7f","pv":["7g7f","3c3d","2g2f"],"actualLine":["7g7f","3c3d"]}
```

### `POST /v1/commentary/generate` — 解説セリフの生成（LLM 等）

**リクエスト**:

```json
{
  "model": "ollama:qwen2.5:7b",
  "sfen": "...",
  "sfenAfter": "...",
  "ply": 15,
  "move": "▲２四飛",
  "usi": "2f2d",
  "persona": "tv",
  "tone": "live",
  "theme": "飛車の活用",
  "recentMoves": ["△２四同歩"],
  "positionFacts": ["飛車で取り返し、飛車先の歩交換が成立しました。"],
  "evaluation": {
    "score": 180,
    "loss": 0,
    "bestText": "▲２四飛",
    "reply": "△２三歩",
    "mate": false,
    "missedMate": false,
    "allowsMate": false
  }
}
```

`recentMoves` は現在の手を除いた直近の指し手です。任意の `positionFacts` には盤面から得た説明や、仮定として記述した応手候補を渡せます。棋譜のヘッダーやコメントは含みません。

**レスポンス**:

```json
{
  "lines": [
    { "role": "listener", "text": "ここで２四飛と走りましたね。", "delivery": "surprise" },
    { "role": "commentator", "text": "ええ、堂々と飛車先を交換して好調です。", "pauseMs": 140 }
  ]
}
```

- `lines` は 1〜6 件まで、各 `text` は 240 文字以内に収められます。`speakerLabel` や読み上げ用 `speechText` が省略された場合は ShogiCast 側で補完します。

### `POST /v1/tts/synthesize` — 音声合成（WAV / Web Audio デコード可能形式）

**リクエスト**:

```json
{
  "model": "custom-tts",
  "text": "堂々と飛車先を交換しましたね。",
  "speechText": "どうどうと、ひしゃさきを、こうかんしましたね。",
  "role": "commentator",
  "delivery": "quiet",
  "voice": "M2"
}
```

**レスポンス**: HTTP `200` で音声バイナリ（例: `Content-Type: audio/wav`）を返します。

---

## 3. 別リポジトリ用・最小スターター例

### Node.js（組み込み `http` のみ・依存ゼロ）

```js
import { createServer } from 'node:http';

const ALLOW = new Set(['https://sakunokyumei.github.io']);
createServer(async (req, res) => {
  const origin = req.headers.origin;
  if (origin && !origin.startsWith('http://127.0.0.1') && !ALLOW.has(origin)) {
    return res.writeHead(403).end();
  }
  const cors = {
    ...(origin ? { 'Access-Control-Allow-Origin': origin, Vary: 'Origin' } : {}),
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    ...(req.headers['access-control-request-private-network'] === 'true'
      ? { 'Access-Control-Allow-Private-Network': 'true' }
      : {}),
  };
  if (req.method === 'OPTIONS') return res.writeHead(204, cors).end();
  if (req.url === '/v1/models') {
    res.writeHead(200, { ...cors, 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({
      protocol: 'shogicast/v1',
      models: [{ id: 'my-node-engine', name: 'My Node Engine', capabilities: ['engine'] }],
    }));
  }
  let body = '';
  for await (const c of req) body += c;
  const { usi } = JSON.parse(body);
  res.writeHead(200, { ...cors, 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ depth: 4, nodes: 1200, elapsed: 20, score: 50, loss: 0, best: usi, pv: [usi] }));
}).listen(4175, '127.0.0.1');
```

### Python（FastAPI 例）

```python
from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

app = FastAPI()
app.add_middleware(
    CORSMiddleware,
    allow_origins=["https://sakunokyumei.github.io", "http://127.0.0.1:4173"],
    allow_methods=["GET", "POST", "OPTIONS"],
    allow_headers=["Content-Type"],
)

@app.middleware("http")
async def add_pna_header(request: Request, call_next):
    response = await call_next(request)
    if request.headers.get("access-control-request-private-network") == "true":
        response.headers["Access-Control-Allow-Private-Network"] = "true"
    return response

@app.get("/v1/models")
def list_models():
    return {
        "protocol": "shogicast/v1",
        "models": [{"id": "my-python-engine", "name": "My Python Engine", "capabilities": ["engine"]}],
    }

@app.post("/v1/engine/analyze")
def analyze(req: dict):
    return {"score": 0, "best": req["usi"], "pv": [req["usi"]], "loss": 0}
```

## 4. ローカルスタジオ拡張（任意）

既存と同じループバック制限、JSON POST とエラー形式を使います。未対応または Alpha 無効の場合は 404 を返せます。

| パス | 入力例 | 応答 |
| --- | --- | --- |
| /v1/studio/inspect | `{"sfen":"…","usi":"7g7f"}` | before, after の各値は先手視点の material, activity, guard, pressure, total。facts は合法手の再生から得た文の配列 |
| /v1/studio/move | `{"sfen":"…","style":"attack"}` | `{"usi":"7g7f"}` |
| /v1/studio/generate | `{"black":"attack","white":"fortress","plies":80}` | 平手初期局面からの USI 配列 moves、静的評価の逆転数 turns、checks、captures、mate、選定用 score |

棋風は attack、fortress、greedy、novice。plies は1〜160の整数で既定80。生成中の重複要求には429を返します。既存の /v1/commentary/generate は任意の verifiedOnly が true なら sfen と usi から再構成可能な文に制限します。ブラウザも照合し、外部の話者名と読み上げ文を使用しません。
