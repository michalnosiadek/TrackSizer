const state = { tracks: [], format: 'mp3', target: 5, quality: 'balanced' };
const $ = (s) => document.querySelector(s);
const dropzone = $('#dropzone'), input = $('#fileInput'), queue = $('#queue');
const mb = (n) => `${(n / 1048576).toFixed(n / 1048576 < 10 ? 1 : 0)} MB`;
const escapeHtml = (s) => s.replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#039;'}[c]));

$('#browse').onclick = () => input.click();
dropzone.onclick = (e) => { if (e.target === dropzone || e.target.classList.contains('drop-icon')) input.click(); };
input.onchange = () => addFiles(input.files);
['dragenter','dragover'].forEach(e => dropzone.addEventListener(e, ev => { ev.preventDefault(); dropzone.classList.add('over'); }));
['dragleave','drop'].forEach(e => dropzone.addEventListener(e, ev => { ev.preventDefault(); dropzone.classList.remove('over'); }));
dropzone.ondrop = e => addFiles(e.dataTransfer.files);
$('#targetSize').oninput = e => { state.target = Number(e.target.value); $('#targetValue').textContent = `${state.target} MB`; };
document.querySelectorAll('[data-format]').forEach(b => b.onclick = () => { state.format = b.dataset.format; document.querySelectorAll('[data-format]').forEach(x => x.classList.toggle('active', x === b)); });
document.querySelectorAll('[data-quality]').forEach(b => b.onclick = () => { state.quality = b.dataset.quality; $('#qualityValue').textContent = b.textContent; document.querySelectorAll('[data-quality]').forEach(x => x.classList.toggle('active', x === b)); });
$('#clearAll').onclick = () => { state.tracks = []; render(); };
$('#convertAll').onclick = () => state.tracks.filter(t => !t.busy && !t.output).forEach(convert);
$('#downloadAll').onclick = () => state.tracks.filter(t => t.output && t.selected).forEach(download);

function addFiles(files) { [...files].filter(f => /\.wav$/i.test(f.name)).forEach(file => state.tracks.push({ id: crypto.randomUUID(), file, selected: true })); render(); }
function render() {
  $('#empty').hidden = state.tracks.length > 0; $('#clearAll').hidden = !state.tracks.length; $('#count').textContent = state.tracks.length;
  $('#convertAll').disabled = !state.tracks.length || state.tracks.every(t => t.output || t.busy);
  queue.innerHTML = state.tracks.map(t => `<div class="track"><div><input class="select-track" data-id="${t.id}" type="checkbox" ${t.selected ? 'checked' : ''} ${t.output ? '' : 'disabled'} aria-label="Select ${escapeHtml(t.file.name)}" /> <span class="track-name">${escapeHtml(t.file.name)}</span><div class="track-meta">${mb(t.file.size)}${t.output ? ` → ${mb(t.output.size)}` : ''}</div></div><div class="track-status ${t.error ? 'error' : t.output ? 'done' : ''}">${t.error || (t.busy ? 'PROCESSING' : t.output ? `<button class="text-button dl" data-id="${t.id}">DOWNLOAD ↓</button>` : `<button class="remove" data-id="${t.id}" title="Remove">×</button>`)}</div><div class="track-progress"><i style="width:${t.progress || 0}%"></i></div></div>`).join('');
  queue.querySelectorAll('.select-track').forEach(b => b.onchange = () => { const t = state.tracks.find(x => x.id === b.dataset.id); t.selected = b.checked; render(); });
  queue.querySelectorAll('.remove').forEach(b => b.onclick = () => { state.tracks = state.tracks.filter(t => t.id !== b.dataset.id); render(); });
  queue.querySelectorAll('.dl').forEach(b => b.onclick = () => download(state.tracks.find(t => t.id === b.dataset.id)));
  const ready = state.tracks.filter(t => t.output), selected = ready.filter(t => t.selected); $('#batchActions').hidden = !ready.length; $('#doneSummary').textContent = ready.length ? `${selected.length} of ${ready.length} selected` : '';
}

async function convert(t) {
  t.busy = true; t.error = ''; render();
  try {
    const audio = await new AudioContext().decodeAudioData(await t.file.arrayBuffer());
    const maxBytes = state.target * 1048576;
    let sampleRate = state.format === 'mp3' ? ({ compact:22050, balanced:32000, quality:44100 }[state.quality]) : ({ compact:22050, balanced:32000, quality:44100 }[state.quality]);
    let channels = audio.numberOfChannels > 1 ? 2 : 1;
    let bitrate = ({ compact:96, balanced:128, quality:192 }[state.quality]);
    if (state.format === 'mp3') {
      const seconds = audio.duration; bitrate = Math.min(bitrate, Math.max(32, Math.floor((maxBytes * 8 / seconds) / 1000)));
      t.output = await encodeMp3(audio, sampleRate, channels, bitrate, p => { t.progress = p; render(); });
    } else {
      // WAV is uncompressed PCM, so calculate the exact sample rate needed to
      // keep the rendered byte count under the selected ceiling.
      const maxRate = Math.floor((maxBytes - 44) / (secondsSafe(audio.duration) * channels * 2)); sampleRate = Math.min(sampleRate, Math.max(1000, maxRate));
      t.output = encodeWav(audio, sampleRate, channels, p => { t.progress = p; render(); });
    }
    t.progress = 100; t.busy = false; render();
  } catch (e) { t.busy = false; t.error = e.message || 'Could not process'; render(); }
}
const secondsSafe = s => Math.max(.1, s);
function channelsData(audio, ch, len) { const out = new Int16Array(len); const src = audio.getChannelData(Math.min(ch, audio.numberOfChannels-1)); for (let i=0;i<len;i++) out[i] = Math.max(-1, Math.min(1, src[Math.floor(i*src.length/len)])) * 32767; return out; }
function encodeWav(audio, rate, channels, progress) { const len = Math.floor(audio.duration * rate), data = new Int16Array(len*channels); for(let c=0;c<channels;c++){ const pcm=channelsData(audio,c,len); for(let i=0;i<len;i++) data[i*channels+c]=pcm[i]; } const buf=new ArrayBuffer(44+data.byteLength), v=new DataView(buf); const w=(o,s)=>[...s].forEach((x,i)=>v.setUint8(o+i,x.charCodeAt(0))); w(0,'RIFF');v.setUint32(4,36+data.byteLength,true);w(8,'WAVE');w(12,'fmt ');v.setUint32(16,16,true);v.setUint16(20,1,true);v.setUint16(22,channels,true);v.setUint32(24,rate,true);v.setUint32(28,rate*channels*2,true);v.setUint16(32,channels*2,true);v.setUint16(34,16,true);w(36,'data');v.setUint32(40,data.byteLength,true); new Int16Array(buf,44).set(data); progress(100); return new Blob([buf],{type:'audio/wav'}); }
async function encodeMp3(audio, rate, channels, bitrate, progress) { if (!window.lamejs) throw new Error('MP3 encoder is still loading — try again in a moment'); const enc=new lamejs.Mp3Encoder(channels,rate,bitrate), len=Math.floor(audio.duration*rate), block=1152, chunks=[]; const pcm=[...Array(channels)].map((_,c)=>channelsData(audio,c,len)); for(let i=0;i<len;i+=block){ const left=pcm[0].subarray(i,Math.min(i+block,len)), right=channels===2?pcm[1].subarray(i,Math.min(i+block,len)):undefined; const out=enc.encodeBuffer(left,right); if(out.length) chunks.push(new Int8Array(out)); progress(Math.min(99, i/len*100)); await new Promise(r=>setTimeout(r,0)); } const end=enc.flush(); if(end.length) chunks.push(new Int8Array(end)); return new Blob(chunks,{type:'audio/mpeg'}); }
function download(t) { const a=document.createElement('a'); a.href=URL.createObjectURL(t.output); a.download=t.file.name.replace(/\.wav$/i,'')+(state.format==='mp3'?'.mp3':'.wav'); a.click(); setTimeout(()=>URL.revokeObjectURL(a.href),1000); }
render();
