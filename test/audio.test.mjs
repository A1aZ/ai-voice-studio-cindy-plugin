import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const root = new URL('../plugin/', import.meta.url);
const read = file => readFileSync(new URL(file, root), 'utf8');
const manifest = JSON.parse(read('ghost.json'));

const mp3 = Buffer.from('ID3abcdefghijk');
function harness(reply, options = {}) {
  let handler,result;
  const calls=[], files=[], deposits=[], results=[];
  const cindy = {
    onHostMessage(fn) { handler=fn; },
    async send(m) {
      if(m.type==='tool-result') {result=m.result;results.push(result);return}
      if(m.kind==='deposit_media') {
        deposits.push(m);
        if (options.deposit) return options.deposit(m);
        return {ok:true,hash:'b'.repeat(64),url:'cindy-media://example.test'};
      }
      calls.push(m);
      return reply ? reply(m) : {ok:true,status:200,encoding:'base64',body:mp3.toString('base64')};
    },
    async fs(w) {
      files.push(w);
      if (options.write) return options.write(w);
      return {ok:true,path:w.path,bytes:Buffer.from(w.content,w.encoding).length};
    }
  };
  vm.runInNewContext(read('main.js'),{cindy,atob,btoa,setTimeout,clearTimeout,Date,...options.clock});
  return {calls,files,deposits,results,async run(args,tool='text_to_speech') {
    await handler({type:'tool-call',callId:'abc',tool,args});
    return result;
  }};
}
test('localized tool metadata and permissions',()=>{
  assert.deepEqual(manifest.cindy,{models:['media_request'],media:['deposit']});
  for(const lang of ['en','zh-CN','ja','ko']){
    const l=JSON.parse(read(manifest.locales[lang]));
    assert(l.name && l.description && l.whenToUse);
    assert.deepEqual(Object.keys(l.tools).sort(),manifest.tools.map(t=>t.name).sort());
    if (lang==='en') for (const key of ['name','description','whenToUse']) assert.equal(l[key],manifest[key]);
    for(const t of manifest.tools){
      assert(l.tools[t.name].description);
      if (lang==='en') assert.equal(l.tools[t.name].description,t.description);
      assert.deepEqual(Object.keys(l.tools[t.name].parameters ?? {}).sort(),
        Object.keys(t.parameters.properties).map(key=>'/properties/'+key).sort());
      for(const key of Object.keys(t.parameters.properties)) assert(l.tools[t.name].parameters['/properties/'+key].description);
    }
  }
});
test('reject unsafe input before generation',async()=>{
  const h=harness();
  for(const a of [...['../a','C:\\temp','a/b','aux.wav','com1','a.mp3.exe','a:stream','x\n','.git'].map(filename=>({filename})),
      {text:' '},{text:'a'.repeat(1201)},{format:'aac'},{voice:'bad'},{speed:3},{style:'a'},{save_deposit:{}},{model:'bad'}])
    assert.equal((await h.run({text:'hi',...a})).errorCode,'INVALID_INPUT');
  assert.equal(h.calls.length,0);
});
test('binary workdir and save tickets',async()=>{
  const h=harness();
  const a=await h.run({text:'hi',filename:'take.mp3'});
  assert.equal(a.bytes,mp3.length);
  assert.equal(h.files[0].callId,'abc');
  assert.deepEqual(Buffer.from(h.files[0].content,h.files[0].encoding),mp3);
  const b=await h.run({text:'hi',save_deposit:{token:'one'}});
  assert.equal(b.root,'save');
  assert.equal(h.files[1].token,'one');
  assert(!JSON.stringify(b).includes('one'));
});
test('never retry host or gateway errors',async()=>{
  for(const [errorCode,reply] of [['OUTCOME_UNKNOWN',()=>({ok:false,errorCode:'OUTCOME_UNKNOWN'})],
    ['OUTCOME_UNKNOWN',()=>{throw Error()}],['PERMISSION_DENIED',()=>({ok:false,errorCode:'PERMISSION_DENIED'})],
    ['HTTP_429',()=>({ok:true,status:429})],['INVALID_AUDIO',()=>({ok:true,status:200,encoding:'base64',body:'!'})]]){
    const h=harness(reply);
    const r=await h.run({text:'hi'});
    assert.equal(r.errorCode,errorCode);
    assert.equal(r.autoRetry,false);
    assert.equal(h.calls.length,1);
    assert.equal(h.files.length,0);
  }
});
test('transcription status and attachment',async()=>{
  const h=harness(()=>({ok:true,status:200,encoding:'utf8',body:'{"text":"hello"}'}));
  const run=a=>h.run(a,'transcribe_audio');
  assert.equal((await run({})).errorCode,'NO_TRANSCRIPTION_MODEL');
  assert.equal((await run({model:'test',audioHash:'bad'})).errorCode,'INVALID_INPUT');
  const hash='a'.repeat(64);
  assert.equal((await run({model:'test',attachments:[hash]})).text,'hello');
  assert.equal(h.calls.length,1);
  assert.equal(h.calls[0].audioHash,hash);
  assert.equal(h.calls[0].operation,'audio.transcribe');
});

test('Qwen streaming PCM sizes finalized for the host without altering samples',async()=>{
  const wav=Buffer.from('52494646bfffff7f57415645666d74201000000001000100c05d000080bb000002001000646174619bffff7f01020304','hex');
  const h=harness(()=>({ok:true,status:200,encoding:'base64',body:wav.toString('base64')}));
  const r=await h.run({text:'hi',filename:'ad-voice.wav'});
  assert.equal(r.headerFixed,true);
  const buf=Buffer.from(h.files[0].content,'base64');
  assert.equal(buf.readUInt32LE(4),40);
  assert.equal(buf.readUInt32LE(40),4);
  assert.deepEqual(buf.subarray(44),wav.subarray(44));
});

test('square PNG icon fits the desktop installation limit', () => {
  assert.equal(manifest.icon, 'assets/icon.png');
  const png = readFileSync(new URL(manifest.icon,root));
  assert(png.length <= 180 * 1024);
  assert.equal(png.subarray(0,8).toString('hex'),'89504e470d0a1a0a');
  assert.equal(png.toString('ascii',12,16),'IHDR');
  assert.equal(png[25], 6, 'Waveform icon must be an RGBA PNG');
  assert.equal(png.readUInt32BE(16),png.readUInt32BE(20));
  assert(png.readUInt32BE(16) >= 256);
});

test('catalog is a free snapshot with no promise of account access', async () => {
  const h=harness();
  const r=await h.run({},'list_audio_models');
  assert.equal(r.live,false);
  assert.equal(r.transcription.code,'NO_TRANSCRIPTION_MODEL');
  const tts=manifest.tools.find(t=>t.name==='text_to_speech');
  assert.deepEqual(Array.from(r.speech,x=>x.model),tts.parameters.properties.model.enum);
  for(const sample of r.verified) {
    assert(r.speech.some(x=>x.model===sample.model && x.voices.includes(sample.voice)));
  }
  assert.equal(h.calls.length,0);
  assert.equal(h.files.length,0);
});

test('only supported cues reach speech input and format follows the bytes',async()=>{
  const h=harness();
  const result=await h.run({text:'Go!',model:'elevenlabs/eleven_v3',style:'excited',filename:'clip.wav',deposit:false});
  assert.equal(h.calls[0].body.input,'[excited] Go!');
  assert.equal(h.calls[0].body.response_format,'wav');
  assert.equal(result.path,'clip.mp3');
  assert.equal(result.audioHash,undefined);
});

test('denied transcription stays a structured refusal',async()=>{
  const h=harness(()=>({ok:false,errorCode:'PERMISSION_DENIED',message:'Access denied'}));
  const args={audioHash:'b'.repeat(64),model:'example/transcribe'};
  const result=await h.run(args,'transcribe_audio');
  assert.equal(result.errorCode,'PERMISSION_DENIED');
  assert.equal(result.autoRetry,false);
  assert.equal(h.calls.length,1);
  assert.equal(h.files.length,0);
});

const flush = () => new Promise(resolve => setImmediate(resolve));
const never = () => new Promise(() => {});

// Only the sandbox uses this clock. Count outstanding timers even on failures.
function fakeClock() {
  let now = 1000;
  const timers = new Map();
  return {
    clock: {
      Date: {now: () => now},
      setTimeout(fn, ms) { timers.set(fn, now + ms); return fn; },
      clearTimeout(fn) { timers.delete(fn); }
    },
    async tick(ms) {
      await flush();
      now += ms;
      for (const [fn, due] of timers) {
        if (due <= now) { timers.delete(fn); fn(); }
      }
      await flush();
    },
    pending: () => timers.size
  };
}

for (const tool of ['text_to_speech','transcribe_audio']) {
  test(tool + ' stops waiting at 75 s, ignoring any late host reply', async () => {
    const time = fakeClock();
    const late = Promise.withResolvers();
    const h = harness(() => late.promise, time);
    const run = h.run(tool === 'text_to_speech' ? {text:'Hello'} :
      {model:'example/transcribe', audioHash:'a'.repeat(64)}, tool);
    await time.tick(74999);
    assert.equal(time.pending(), 1);
    assert.equal(h.results.length, 0);
    await time.tick(1);
    assert.equal(h.results.length, 1);
    const r = await run;
    assert.equal(r.errorCode, 'GATEWAY_TIMEOUT');
    assert.equal(r.autoRetry, false);
    assert.equal(r.stage, 'media_request');
    assert.equal(r.elapsedMs, 75000);
    assert.match(r.message, /charg/i);
    late.resolve({ok:true,status:200,encoding:'base64',body:mp3.toString('base64')});
    await flush();
    assert.equal(h.calls.length, 1);
    assert.equal(h.results.length, 1);
    assert.equal(h.deposits.length + h.files.length + time.pending(), 0);
  });
}

test('deposit timeout is a warning and still saves the original bytes once', async () => {
  const time = fakeClock();
  const h = harness(undefined, {...time,deposit:never});
  const run = h.run({text:'hi',save_deposit:{token:'once'}});
  await time.tick(19999);
  assert.equal(h.files.length,0);
  await time.tick(1);
  assert.equal(h.results.length,1);
  const r = await run;
  assert.equal(r.ok,true);
  assert.match(r.depositError,/deposit_media.*20000/);
  assert.equal(h.files[0].token,'once');
  assert.deepEqual(Buffer.from(h.files[0].content,'base64'),mp3);
  assert.deepEqual([h.calls.length,h.deposits.length,h.files.length,time.pending()],[1,1,1,0]);
});

test('write timeout keeps the managed audio reference and does not retry',async()=>{
  const time = fakeClock();
  const late = Promise.withResolvers();
  const h = harness(undefined,{...time,write:()=>late.promise});
  const run = h.run({text:'hi'});
  await time.tick(19999);
  assert.equal(h.results.length,0);
  await time.tick(1);
  assert.equal(h.results.length,1);
  const r = await run;
  assert.equal(r.errorCode,'WRITE_UNKNOWN');
  assert.equal(r.stage,'fs_write');
  assert.equal(r.elapsedMs,20000);
  assert.equal(r.autoRetry,false);
  assert.equal(r.audioHash,'b'.repeat(64));
  late.reject(new Error('late rejection'));
  await flush();
  assert.deepEqual([h.calls.length,h.files.length,h.results.length,time.pending()],[1,1,1,0]);
});

test('each step gets its own timer even if two consecutive steps time out',async()=>{
  const time = fakeClock();
  const h = harness(undefined,{...time,deposit:never,write:never});
  const run = h.run({text:'hi'});
  await time.tick(20000);
  assert.equal(h.files.length,1);
  assert.equal(h.results.length,0);
  await time.tick(20000);
  assert.equal(h.results.length,1);
  const r = await run;
  assert.equal(r.stage,'fs_write');
  assert.match(r.depositError,/deposit_media/);
  assert.equal(r.elapsedMs,20000);
  assert.equal(time.pending(),0);
});

test('all timers clear on early resolution, denial, and rejection',async()=>{
  const reject = () => Promise.reject(new Error('offline'));
  for (const [reply,options] of [[undefined,{}],[reject,{}],[()=>({ok:false,errorCode:'PERMISSION_DENIED'}),{}],
    [undefined,{deposit:reject}],[undefined,{write:reject}]]) {
    const time = fakeClock();
    const h = harness(reply,{...time,...options});
    await h.run({text:'test'});
    assert.equal(time.pending(),0);
    assert.equal(h.calls.length,1);
  }
});

test('format precedence and unverified Flash listing',async()=>{
  const h = harness();
  const catalog = await h.run({},'list_audio_models');
  const flash = 'qwen/qwen-audio-3.1-tts-flash';
  assert(catalog.speech.some(s=>s.model===flash));
  assert(!catalog.verified.some(s=>s.model===flash));
  for(const [args,expected] of [[{},'wav'],[{filename:'take'},'wav'],[{model:flash},'wav'],
    [{model:'elevenlabs/eleven_v3'},'mp3'],[{model:'elevenlabs/eleven_multilingual_v2'},'mp3'],
    [{format:'mp3'},'mp3'],[{filename:'take.mp3'},'mp3'],[{model:'elevenlabs/eleven_v3',filename:'take.wav'},'wav']]){
    const r=await h.run({text:'test',...args});
    assert.equal(r.ok,true);
    assert.equal(h.calls.at(-1).body.response_format,expected);
    assert.equal(r.requestedFormat,expected);
    assert.equal(r.format,'mp3');
  }
});
