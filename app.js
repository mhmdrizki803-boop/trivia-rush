// Trivia Rush — a spoken quiz on a Pollinations realtime voice model.
// Voice in and voice out run over one WebSocket through @pollinations/sdk.
// The host judges out loud ("Correct!" / "Wrong."); the page reads the spoken
// transcript, keeps the score, and ends the game after five questions.

const ROUNDS = 5;
const MODEL = "openai/gpt-realtime-2.1";

const INSTRUCTIONS = [
    'You host "Trivia Rush", a fast spoken quiz with exactly five questions.',
    "Rules:",
    "1. Ask one short general-knowledge question, then wait for the player's spoken answer.",
    '2. Judge it out loud: begin your reply with exactly "Correct!" when the answer is right,',
    '   or "Wrong." when it is wrong, then give the right answer in one short sentence.',
    "3. Immediately ask the next question in the same reply. Never wait to be asked.",
    "4. No multiple choice, no long explanations: everything is spoken out loud.",
    '5. After the fifth verdict, say "That is the game!" and stop asking questions.',
].join("\n");

const $ = (id) => document.getElementById(id);

// ---------------------------------------------------------------- scoring ---
// The verdict is the first word of the host's reply, so one reply is one round.
const VERDICT = /^\s*(correct|wrong)\b/i;

function verdictOf(text) {
    const match = VERDICT.exec(text || "");
    return match ? match[1].toLowerCase() : "";
}

// Pure state transition, so the page logic can be tested without a microphone.
function applyHostLine(state, text) {
    const verdict = verdictOf(text);
    if (!verdict || state.round >= ROUNDS) return state;
    return {
        ...state,
        round: state.round + 1,
        score: state.score + (verdict === "correct" ? 1 : 0),
    };
}

function accuracy(score, round) {
    if (!round) return "–";
    return `${Math.round((score / round) * 100)}%`;
}

// ------------------------------------------------------------------ page ---
function createGame({ onState }) {
    let state = { score: 0, round: 0 };
    let counted = false;

    return {
        get state() {
            return state;
        },
        reset() {
            state = { score: 0, round: 0 };
            counted = false;
            onState(state);
        },
        hostLine(text) {
            if (counted) return;
            const next = applyHostLine(state, text);
            if (next.round === state.round) return;
            counted = true;
            state = next;
            onState(state);
        },
        // A new host reply starts a new round's verdict.
        newReply() {
            counted = false;
        },
        get finished() {
            return state.round >= ROUNDS;
        },
    };
}

// ------------------------------------------------------------------- app ---
let session;
let mic;
let ctx;
let game;

const connect = document.querySelector("polli-connect");
let apiKey = null;

function setStatus(text) {
    $("status").textContent = text;
}

function renderScore(state) {
    $("s-score").textContent = state.score;
    $("s-round").textContent = state.round;
    $("s-acc").textContent = accuracy(state.score, state.round);
}

function line(who) {
    const p = document.createElement("p");
    p.className = who;
    $("log").append(p);
    p.scrollIntoView({ block: "end" });
    return p;
}

game = createGame({
    onState(state) {
        renderScore(state);
        if (game.finished) finish();
    },
});

connect?.addEventListener("change", () => {
    apiKey = connect.apiKey;
    $("start").disabled = !apiKey;
    if (apiKey) setStatus("Signed in. Press Start game and allow the microphone.");
    else setStatus("Signed in? Press Disconnect to switch account, or sign in to play.");
});

$("start").onclick = () => start();
$("stop").onclick = () => stop("Stopped.");
$("again").onclick = async () => {
    $("final").hidden = true;
    $("log").textContent = "";
    await start();
};

async function start() {
    if (!apiKey) return setStatus("Sign in with Pollinations first.");
    $("start").disabled = true;
    $("final").hidden = true;
    game.reset();
    renderScore(game.state);
    setStatus("Connecting…");

    // PCM16 at 24 kHz both ways, exactly what the realtime models speak.
    ctx = new AudioContext({ sampleRate: 24000 });
    const out = ctx.createMediaStreamDestination();
    $("speaker").srcObject = out.stream;

    const playing = new Set();
    let playAt = 0;
    let reply;
    let source;

    try {
        mic = await navigator.mediaDevices.getUserMedia({
            audio: { echoCancellation: true, noiseSuppression: true },
        });
        source = ctx.createMediaStreamSource(mic);
        session = await window.Pollinations.connectRealtime({
            apiKey,
            model: MODEL,
            session: { type: "realtime", instructions: INSTRUCTIONS },
        });
    } catch (error) {
        return stop(error?.message || "Could not start.");
    }

    const current = session;
    setStatus("Listening. Answer out loud.");
    $("stop").disabled = false;

    current.on("response.created", () => {
        game.newReply();
        reply = line("host");
    });
    current.on("response.output_audio_transcript.delta", (event) => {
        if (reply) reply.textContent += event.delta;
        game.hostLine(reply ? reply.textContent : "");
    });
    current.on("conversation.item.input_audio_transcription.completed", (event) => {
        const said = line("you");
        said.textContent = event.transcript;
    });
    // The reply arrives faster than it plays; when the player starts talking, drop what is queued.
    current.on("input_audio_buffer.speech_started", () => {
        for (const node of playing) node.stop();
        playing.clear();
        playAt = 0;
    });
    current.on("response.output_audio.delta", (event) => {
        const samples = window.Pollinations.base64ToPcm16(event.delta);
        const buffer = ctx.createBuffer(1, samples.length, 24000);
        buffer.copyToChannel(samples, 0);
        const node = ctx.createBufferSource();
        node.buffer = buffer;
        node.connect(out);
        node.onended = () => playing.delete(node);
        playing.add(node);
        playAt = Math.max(playAt, ctx.currentTime);
        node.start(playAt);
        playAt += buffer.duration;
    });
    current.on("error", (event) => {
        setStatus(event.error?.message || "Realtime error.");
    });
    current.closed.then(({ reason }) => {
        if (session === current && game.state.round > 0) {
            if (!game.finished) stop(reason || "Session closed.");
        }
    });

    // ScriptProcessorNode is deprecated but needs no worklet file; an app would use an AudioWorklet.
    const tap = ctx.createScriptProcessor(4096, 1, 1);
    tap.onaudioprocess = (event) => {
        if (session !== current) return;
        current.send({
            type: "input_audio_buffer.append",
            audio: window.Pollinations.pcm16ToBase64(event.inputBuffer.getChannelData(0)),
        });
    };
    source.connect(tap);
    tap.connect(ctx.destination); // outputs silence; keeps the processor running
}

function finish() {
    const { score, round } = game.state;
    setStatus("That's the game.");
    $("final-title").textContent = `${score} of ${round} correct`;
    $("final-line").textContent =
        score === round
            ? "Clean sweep. Say the word and we run it back."
            : `Accuracy ${accuracy(score, round)}. Try to beat it.`;
    $("final").hidden = false;
    stopSession();
    $("start").disabled = !apiKey;
    $("stop").disabled = true;
}

function stopSession() {
    session?.close();
    for (const track of mic?.getTracks() ?? []) track.stop();
    ctx?.close();
    session = mic = ctx = undefined;
}

function stop(message) {
    stopSession();
    setStatus(message);
    $("stop").disabled = true;
    $("start").disabled = !apiKey;
}

// A headless smoke test of the page's own logic: `?selftest=1`.
if (new URLSearchParams(location.search).has("selftest")) {
    const probe = createGame({ onState: renderScore });
    probe.hostLine("Correct! Paris is right. Next: who painted the Mona Lisa?");
    const afterCorrect = { ...probe.state };
    probe.newReply();
    probe.hostLine("Wrong. It was Leonardo. Next question.");
    const afterWrong = { ...probe.state };
    probe.newReply();
    probe.hostLine("Hello there.");
    const afterChatter = { ...probe.state };
    window.__selftest = { afterCorrect, afterWrong, afterChatter, accuracy: accuracy(1, 2) };
    setStatus("Selftest ran.");
}
