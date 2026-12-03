(() => {
  const tg = window.Telegram?.WebApp;
  const $ = (selector) => document.querySelector(selector);
  const days = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб'];
  const dayNames = ['Понедельник', 'Вторник', 'Среда', 'Четверг', 'Пятница', 'Суббота'];
  const defaultState = {schedule:{}, week:'upper', appearance:{color:'#8b7cff',style:'glass',radius:20,font:16}};
  let state = structuredClone(defaultState);
  let selectedDay = Math.min(5, (new Date().getDay() + 6) % 7);
  let cloudReady = false;

  function haptic(style='light') { try { tg?.HapticFeedback?.impactOccurred(style); } catch (_) {} }
  function saveLocal() { try { localStorage.setItem('class-schedule-v1', JSON.stringify(state)); } catch (_) {} }
  function loadLocal() { try { const value=JSON.parse(localStorage.getItem('class-schedule-v1')); if(value && typeof value==='object') state={...defaultState,...value,appearance:{...defaultState.appearance,...value.appearance}}; } catch (_) {} }
  function cloudGet(key) { return new Promise(resolve => { if(!tg?.CloudStorage) return resolve(null); tg.CloudStorage.getItem(key,(err,value)=>resolve(err?null:value||null)); }); }
  function cloudSet(key,value) { return new Promise(resolve => { if(!tg?.CloudStorage) return resolve(false); tg.CloudStorage.setItem(key,value,err=>resolve(!err)); }); }
  function applyAppearance() {
    const a=state.appearance; document.documentElement.style.setProperty('--accent',a.color); document.documentElement.style.setProperty('--radius',`${a.radius}px`); document.documentElement.style.setProperty('--font-size',`${a.font}px`);
    document.body.classList.toggle('style-oled',a.style==='oled'); document.body.classList.toggle('style-minimal',a.style==='minimal');
    $('#customColor').value=a.color.replace('#',''); $('#radiusRange').value=a.radius; $('#radiusOutput').value=`${a.radius} px`; $('#fontRange').value=a.font; $('#fontOutput').value=`${a.font} px`;
    document.querySelectorAll('.style-option').forEach(b=>b.classList.toggle('selected',b.dataset.style===a.style)); document.querySelectorAll('.swatches button').forEach(b=>b.classList.toggle('selected',b.dataset.color.toLowerCase()===a.color.toLowerCase()));
  }
  async function persist() { saveLocal(); if(cloudReady) await cloudSet('class-schedule-v1',JSON.stringify(state)); }
  function lessonsFor(day=selectedDay) { return (state.schedule[day]||[]).filter(x=>x.week==='both'||x.week===state.week).sort((a,b)=>a.start.localeCompare(b.start)); }
  function timeToMinutes(t) { const [h,m]=t.split(':').map(Number); return h*60+m; }
  function esc(text='') { return String(text).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])); }
  function renderDays() {
    const now=new Date(); const monday=new Date(now); monday.setDate(now.getDate()-((now.getDay()+6)%7));
    $('#dayStrip').innerHTML=days.map((name,i)=>{const date=new Date(monday);date.setDate(monday.getDate()+i);return `<button class="day-chip ${i===selectedDay?'active':''}" data-day="${i}"><span>${name}</span><b>${date.getDate()}</b>${(state.schedule[i]||[]).length?'<i></i>':'<i style="opacity:0"></i>'}</button>`}).join('');
    document.querySelectorAll('.day-chip').forEach(b=>b.addEventListener('click',()=>{haptic();selectedDay=Number(b.dataset.day);render();}));
    const date=new Date(monday);date.setDate(monday.getDate()+selectedDay); $('#selectedDate').textContent=new Intl.DateTimeFormat('ru-RU',{month:'long',day:'numeric'}).format(date).toUpperCase(); $('#dayTitle').textContent=dayNames[selectedDay];
  }
  function renderTimeline() {
    const list=lessonsFor(); const timeline=$('#timeline'); const now=new Date(); const nowM=now.getHours()*60+now.getMinutes()+now.getSeconds()/60;
    $('#lessonCount').textContent=`${list.length} ${list.length===1?'занятие':list.length>1&&list.length<5?'занятия':'занятий'}`;
    if(!list.length){timeline.innerHTML='<div class="empty-state"><strong>Свободный день</strong>Здесь пока нет занятий</div>';return;}
    let html=''; list.forEach((lesson,index)=>{
      const start=timeToMinutes(lesson.start),end=timeToMinutes(lesson.end),current=nowM>=start&&nowM<end;
      if(index&&start>timeToMinutes(list[index-1].end)){const gap=start-timeToMinutes(list[index-1].end);html+=`<div class="break-card">Перерыв · ${gap} мин</div>`;}
      const remaining=Math.max(0,Math.ceil((end-nowM)*60)); const progress=Math.max(0,Math.min(100,((nowM-start)/(end-start))*100));
      const status=current?`<div class="lesson-status"><span>Сейчас идёт</span><span>До конца: ${String(Math.floor(remaining/60)).padStart(2,'0')}:${String(remaining%60).padStart(2,'0')}</span></div><div class="progress-track"><i style="width:${progress}%"></i></div>`:'';
      html+=`<article class="lesson-card ${current?'current':''}" data-id="${esc(lesson.id)}"><div class="lesson-top"><div><h3 class="lesson-name">${esc(lesson.subject)}</h3><span class="lesson-time">${esc(lesson.start)} — ${esc(lesson.end)}</span></div>${lesson.room?`<span class="lesson-room">Каб. ${esc(lesson.room)}</span>`:''}</div>${lesson.note?`<p class="lesson-note">${esc(lesson.note)}</p>`:''}${status}</article>`;
    }); timeline.innerHTML=html;
    timeline.querySelectorAll('.lesson-card').forEach(card=>card.addEventListener('click',()=>editLesson(card.dataset.id)));
  }
  function renderHero() {
    const list=lessonsFor(),now=new Date(),m=now.getHours()*60+now.getMinutes()+now.getSeconds()/60; const current=list.find(x=>m>=timeToMinutes(x.start)&&m<timeToMinutes(x.end));
    $('#heroLabel').textContent=new Intl.DateTimeFormat('ru-RU',{weekday:'long',day:'numeric',month:'long'}).format(now);
    if(current){const left=Math.max(0,Math.ceil((timeToMinutes(current.end)-m)*60));$('#heroTitle').textContent=`${String(Math.floor(left/60)).padStart(2,'0')}:${String(left%60).padStart(2,'0')} до конца`;$('#heroSubtitle').textContent=current.subject;return;}
    const next=list.find(x=>timeToMinutes(x.start)>m); if(next){const gap=timeToMinutes(next.start)-m;$('#heroTitle').textContent='Небольшая пауза';$('#heroSubtitle').textContent=`${next.subject} через ${Math.ceil(gap)} мин`;}else{$('#heroTitle').textContent=list.length?'Занятия закончились':'Всё по плану';$('#heroSubtitle').textContent=list.length?'Можно выдохнуть — до завтра!':'Добавь занятия, чтобы начать';}
  }
  function render(){renderDays();renderTimeline();renderHero();applyAppearance();document.querySelectorAll('[data-week]').forEach(b=>b.classList.toggle('selected',b.dataset.week===state.week));}
  function openForm(lesson=null){$('#lessonForm').reset();$('#lessonId').value=lesson?.id||'';$('#formHeading').textContent=lesson?'Изменить занятие':'Новое занятие';$('#subject').value=lesson?.subject||'';$('#startTime').value=lesson?.start||'09:00';$('#endTime').value=lesson?.end||'10:30';$('#room').value=lesson?.room||'';$('#note').value=lesson?.note||'';$('#lessonWeek').value=lesson?.week||state.week;$('#deleteLesson').classList.toggle('hidden',!lesson);$('#lessonDialog').showModal();setTimeout(()=>$('#subject').focus(),50);}
  function editLesson(id){const lesson=(state.schedule[selectedDay]||[]).find(x=>x.id===id);if(lesson)openForm(lesson);}
  async function init(){
    if(tg){tg.ready();tg.expand();tg.setHeaderColor?.('#10131b');tg.setBackgroundColor?.('#10131b');}
    loadLocal(); const cloud=await cloudGet('class-schedule-v1'); if(cloud){try{state={...defaultState,...JSON.parse(cloud),appearance:{...defaultState.appearance,...JSON.parse(cloud).appearance}};}catch(_){}} cloudReady=Boolean(tg?.CloudStorage);render();
    document.querySelectorAll('.main-tab').forEach(b=>b.addEventListener('click',()=>{haptic();document.querySelectorAll('.main-tab').forEach(x=>x.classList.toggle('active',x===b));$('#scheduleView').classList.toggle('hidden',b.dataset.view!=='schedule');$('#appearanceView').classList.toggle('hidden',b.dataset.view!=='appearance');}));
    document.querySelectorAll('[data-week]').forEach(b=>b.addEventListener('click',async()=>{haptic();state.week=b.dataset.week;render();await persist();}));
    $('#addLesson').addEventListener('click',()=>{haptic();openForm();});$('#addTop').addEventListener('click',()=>{haptic();openForm();});$('.close-dialog').addEventListener('click',()=>$('#lessonDialog').close());
    $('#lessonForm').addEventListener('submit',async e=>{e.preventDefault();haptic('medium');const id=$('#lessonId').value||crypto.randomUUID();const item={id,subject:$('#subject').value.trim(),start:$('#startTime').value,end:$('#endTime').value,room:$('#room').value.trim(),note:$('#note').value.trim(),week:$('#lessonWeek').value};if(timeToMinutes(item.end)<=timeToMinutes(item.start)){alert('Время окончания должно быть позже времени начала.');return;}const arr=state.schedule[selectedDay]||[];const index=arr.findIndex(x=>x.id===id);if(index>=0)arr[index]=item;else arr.push(item);state.schedule[selectedDay]=arr;$('#lessonDialog').close();render();await persist();});
    $('#deleteLesson').addEventListener('click',async()=>{const id=$('#lessonId').value;state.schedule[selectedDay]=(state.schedule[selectedDay]||[]).filter(x=>x.id!==id);haptic('medium');$('#lessonDialog').close();render();await persist();});
    document.querySelectorAll('.style-option').forEach(b=>b.addEventListener('click',()=>{haptic();state.appearance.style=b.dataset.style;applyAppearance();persist();}));
    document.querySelectorAll('.swatches button').forEach(b=>b.addEventListener('click',()=>{haptic();state.appearance.color=b.dataset.color;applyAppearance();persist();}));
    $('#customColor').addEventListener('input',e=>{const hex=e.target.value.replace('#','');if(/^[0-9a-fA-F]{6}$/.test(hex)){state.appearance.color=`#${hex}`;applyAppearance();persist();}});
    $('#radiusRange').addEventListener('input',e=>{state.appearance.radius=Number(e.target.value);applyAppearance();persist();});$('#fontRange').addEventListener('input',e=>{state.appearance.font=Number(e.target.value);applyAppearance();persist();});
    $('#saveAppearance').addEventListener('click',async()=>{haptic('medium');await persist();alert('Оформление сохранено');});
    $('#syncButton').addEventListener('click',async()=>{haptic('medium');const payload={version:1,timezone:Intl.DateTimeFormat().resolvedOptions().timeZone||'UTC',schedule:state.schedule};if(tg?.sendData){tg.sendData(JSON.stringify(payload));$('#syncNote').textContent='Расписание отправлено боту. Вернись сюда после подтверждения.';}else{await navigator.clipboard?.writeText(JSON.stringify(payload));$('#syncNote').textContent='Открой приложение через кнопку меню бота, чтобы синхронизировать расписание.';alert('Для синхронизации открой Mini App через Telegram.');}});
    setInterval(()=>{renderTimeline();renderHero();},1000);
  }
  init();
})();
