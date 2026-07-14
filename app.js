const form = document.querySelector('#analysis-form');
const placeInput = document.querySelector('#place');
const startDateInput = document.querySelector('#start-date');
const endDateInput = document.querySelector('#end-date');
const startYearInput = document.querySelector('#start-year');
const endYearInput = document.querySelector('#end-year');
const submitButton = document.querySelector('#submit-button');
const status = document.querySelector('#status');
const results = document.querySelector('#results');
const chart = document.querySelector('#chart');
const months = ['Gennaio','Febbraio','Marzo','Aprile','Maggio','Giugno','Luglio','Agosto','Settembre','Ottobre','Novembre','Dicembre'];

const today = new Date();
const archiveCutoff = new Date(today);
archiveCutoff.setDate(archiveCutoff.getDate() - 5);
endYearInput.max = today.getFullYear();
startYearInput.max = today.getFullYear();
endYearInput.value = today.getFullYear() - 1;

initializeDatePickers();

form.addEventListener('submit', async event => {
  event.preventDefault();
  const startYear = Number(startYearInput.value);
  const endYear = Number(endYearInput.value);
  const startDate = parseDayMonth(startDateInput.value);
  const endDate = parseDayMonth(endDateInput.value);
  if (!startDate || !endDate) return showError('Inserisci le date nel formato GG/MM, ad esempio 15/06.');
  if (startYear > endYear) return showError('L’anno iniziale deve precedere quello finale.');
  if (startDate.code > endDate.code) return showError('La data iniziale deve precedere quella finale nello stesso anno.');
  if (endYear - startYear > 85) return showError('Per una lettura chiara, scegli un periodo massimo di 85 anni.');

  setLoading(true, 'Cerco la località…');
  try {
    const location = await geocode(placeInput.value.trim());
    status.textContent = 'Recupero e analizzo i dati giornalieri…';
    const weather = await fetchWeather(location, startYear, endYear);
    const annual = aggregateByYear(weather.daily, startDate, endDate, startYear, endYear);
    if (!annual.length) throw new Error('Non risultano dati completi per il periodo selezionato.');
    renderResults(location, startDate, endDate, startYear, endYear, annual);
    status.textContent = '';
  } catch (error) {
    showError(error.message || 'Non è stato possibile completare l’analisi.');
  } finally {
    setLoading(false);
  }
});

async function geocode(query) {
  if (!query) throw new Error('Inserisci una località.');
  const url = new URL('https://geocoding-api.open-meteo.com/v1/search');
  url.search = new URLSearchParams({ name: query, count: '1', language: 'it', format: 'json' });
  const response = await fetch(url);
  if (!response.ok) throw new Error('Il servizio di ricerca località non risponde.');
  const payload = await response.json();
  if (!payload.results?.length) throw new Error('Località non trovata. Prova ad aggiungere regione o Paese.');
  return payload.results[0];
}

async function fetchWeather(location, startYear, endYear) {
  const start = `${startYear}-01-01`;
  let end = `${endYear}-12-31`;
  const cutoffIso = archiveCutoff.toISOString().slice(0,10);
  if (start > cutoffIso) throw new Error('Il mese selezionato non è ancora disponibile nell’archivio storico.');
  if (end > cutoffIso) end = cutoffIso;
  const url = new URL('https://archive-api.open-meteo.com/v1/archive');
  url.search = new URLSearchParams({
    latitude: location.latitude,
    longitude: location.longitude,
    start_date: start,
    end_date: end,
    daily: 'temperature_2m_max,temperature_2m_min',
    timezone: 'auto'
  });
  const response = await fetch(url);
  if (!response.ok) {
    const payload = await response.json().catch(() => ({}));
    if (response.status === 429) throw new Error('Troppe analisi ravvicinate: attendi qualche minuto e riprova.');
    throw new Error(payload.reason || 'Il servizio meteo non risponde.');
  }
  return response.json();
}

function aggregateByYear(daily, startDate, endDate, startYear, endYear) {
  const grouped = new Map();
  daily.time.forEach((date, index) => {
    const [year, observedMonth, observedDay] = date.split('-').map(Number);
    const observedCode = observedMonth*100+observedDay;
    if (observedCode < startDate.code || observedCode > endDate.code) return;
    if (!grouped.has(year)) grouped.set(year, { max: [], min: [] });
    const group = grouped.get(year);
    if (daily.temperature_2m_max[index] != null) group.max.push(daily.temperature_2m_max[index]);
    if (daily.temperature_2m_min[index] != null) group.min.push(daily.temperature_2m_min[index]);
  });
  return [...grouped.entries()]
    .filter(([year, values]) => year >= startYear && year <= endYear && values.max.length)
    .map(([year, values]) => ({
      year,
      max: average(values.max),
      min: average(values.min),
      days: Math.min(values.max.length, values.min.length),
      complete: values.max.length === expectedDays(year, startDate.code, endDate.code)
    }));
}

function renderResults(location, startDate, endDate, startYear, endYear, data) {
  const fullName = [location.name, location.admin1, location.country].filter(Boolean).join(', ');
  const avgMax = average(data.map(d => d.max));
  const avgMin = average(data.map(d => d.min));
  const slopeMax = regression(data, 'max').slope * 10;
  const slopeMin = regression(data, 'min').slope * 10;
  const first = data[0];
  const last = data.at(-1);
  const changeMax = last.max-first.max;
  const changeMin = last.min-first.min;
  const partial = data.filter(d => !d.complete);

  document.querySelector('#result-location').textContent = fullName;
  document.querySelector('#result-period').textContent = `${periodLabel(startDate, endDate)} · ${startYear}–${endYear}`;
  document.querySelector('#avg-max').textContent = `${format(avgMax)} °C`;
  document.querySelector('#avg-min').textContent = `${format(avgMin)} °C`;
  document.querySelector('#change-max-label').textContent = `Variazione massime · ${first.year}→${last.year}`;
  document.querySelector('#change-min-label').textContent = `Variazione minime · ${first.year}→${last.year}`;
  document.querySelector('#change-max').textContent = `${signed(changeMax)} °C`;
  document.querySelector('#change-min').textContent = `${signed(changeMin)} °C`;
  document.querySelector('#trend-max').textContent = `${signed(slopeMax)} °C / decennio`;
  document.querySelector('#trend-min').textContent = `${signed(slopeMin)} °C / decennio`;
  document.querySelector('#data-note').textContent = partial.length
    ? `${partial.map(d => d.year).join(', ')}: periodo parziale, indicato nel grafico e incluso nelle medie.`
    : `${data.length} periodi annuali completi, ${data.reduce((sum,d)=>sum+d.days,0).toLocaleString('it-IT')} osservazioni giornaliere.`;

  renderChart(data);
  renderTable(data);
  results.hidden = false;
  results.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function renderChart(data) {
  chart.replaceChildren();
  const NS = 'http://www.w3.org/2000/svg';
  const W = 1100, H = 460, margin = { top: 20, right: 24, bottom: 48, left: 50 };
  const allValues = data.flatMap(d => [d.max, d.min]);
  const low = Math.floor(Math.min(...allValues) / 2) * 2 - 2;
  const high = Math.ceil(Math.max(...allValues) / 2) * 2 + 2;
  const x = year => margin.left + (year-data[0].year) / Math.max(1, data.at(-1).year-data[0].year) * (W-margin.left-margin.right);
  const y = value => H-margin.bottom-(value-low)/(high-low)*(H-margin.top-margin.bottom);
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
  svg.setAttribute('aria-hidden', 'true');
  chart.append(svg);
  const add = (name, attrs, parent=svg) => {
    const node = document.createElementNS(NS, name);
    Object.entries(attrs).forEach(([key,value]) => node.setAttribute(key,value));
    parent.append(node);
    return node;
  };
  const yStep = high-low <= 16 ? 2 : 4;
  for (let value=low; value<=high; value+=yStep) {
    add('line', { x1:margin.left, y1:y(value), x2:W-margin.right, y2:y(value), class:'grid' });
    const label = add('text', { x:margin.left-10, y:y(value)+4, 'text-anchor':'end', class:'axis-label' });
    label.textContent = `${value}°`;
  }
  const tickCount = Math.min(7, data.length);
  const tickIndexes = [...new Set(Array.from({length:tickCount},(_,i)=>Math.round(i*(data.length-1)/Math.max(1,tickCount-1))))];
  tickIndexes.forEach(index => {
    const d = data[index];
    add('line', { x1:x(d.year), y1:margin.top, x2:x(d.year), y2:H-margin.bottom, class:'grid' });
    const label = add('text', { x:x(d.year), y:H-18, 'text-anchor':'middle', class:'axis-label' });
    label.textContent = d.year;
  });
  const path = key => data.map((d,i)=>`${i?'L':'M'}${x(d.year).toFixed(1)},${y(d[key]).toFixed(1)}`).join(' ');
  add('path', { d:path('max'), class:'series max' });
  add('path', { d:path('min'), class:'series min' });
  ['max','min'].forEach(key => {
    const line = regression(data,key);
    add('line', { x1:x(data[0].year), y1:y(line.at(data[0].year)), x2:x(data.at(-1).year), y2:y(line.at(data.at(-1).year)), class:`trend-line series ${key}` });
  });
  let guide = null;
  data.forEach((d,index) => {
    ['max','min'].forEach(key => add('circle', { cx:x(d.year), cy:y(d[key]), r:3.8, class:`point ${key}` }));
    const left = index === 0 ? margin.left : (x(data[index-1].year)+x(d.year))/2;
    const right = index === data.length-1 ? W-margin.right : (x(d.year)+x(data[index+1].year))/2;
    const hit = add('rect', { x:left, y:margin.top, width:Math.max(1,right-left), height:H-margin.top-margin.bottom, class:'hit' });
    const show = () => {
      guide?.remove();
      guide = add('line', { x1:x(d.year), y1:margin.top, x2:x(d.year), y2:H-margin.bottom, class:'guide' });
      document.querySelector('#hover-detail').textContent = `${d.year}: massime ${format(d.max)} °C · minime ${format(d.min)} °C${d.complete?'':' · parziale'}`;
    };
    hit.addEventListener('mouseenter', show);
    hit.addEventListener('touchstart', show, { passive:true });
    hit.addEventListener('mouseleave', () => { guide?.remove(); guide=null; });
  });
}

function renderTable(data) {
  const body = document.querySelector('#data-table');
  body.replaceChildren(...data.map(d => {
    const row = document.createElement('tr');
    [d.year, `${format(d.max)} °C`, `${format(d.min)} °C`, `${d.days}${d.complete?'':' (parziale)'}`].forEach(value => {
      const cell = document.createElement('td');
      cell.textContent = value;
      row.append(cell);
    });
    return row;
  }));
}

function regression(data, key) {
  const meanX = average(data.map(d => d.year));
  const meanY = average(data.map(d => d[key]));
  const denominator = data.reduce((sum,d)=>sum+(d.year-meanX)**2,0);
  const slope = denominator ? data.reduce((sum,d)=>sum+(d.year-meanX)*(d[key]-meanY),0)/denominator : 0;
  return { slope, intercept:meanY-slope*meanX, at(year) { return this.intercept+this.slope*year; } };
}

function average(values) { return values.reduce((sum,value)=>sum+value,0)/values.length; }
function expectedDays(year, startCode, endCode) {
  let total = 0;
  const cursor = new Date(Date.UTC(year,0,1));
  while (cursor.getUTCFullYear() === year) {
    const code = (cursor.getUTCMonth()+1)*100+cursor.getUTCDate();
    if (code >= startCode && code <= endCode) total++;
    cursor.setUTCDate(cursor.getUTCDate()+1);
  }
  return total;
}
function parseDayMonth(value) {
  const match = value.trim().match(/^(\d{2})\/(\d{2})$/);
  if (!match) return null;
  const day = Number(match[1]);
  const month = Number(match[2]);
  const validDay = new Date(2000, month, 0).getDate();
  if (month < 1 || month > 12 || day < 1 || day > validDay) return null;
  return {day,month,code:month*100+day};
}
function initializeDatePickers() {
  document.querySelectorAll('[data-date-picker]').forEach(picker => {
    const input = picker.querySelector('input');
    const trigger = picker.querySelector('.date-trigger');
    const popover = picker.querySelector('.calendar-popover');
    const selected = parseDayMonth(input.value);
    let visibleMonth = selected.month;

    const render = () => {
      popover.replaceChildren();
      const monthSelect = document.createElement('select');
      monthSelect.className = 'calendar-month';
      monthSelect.setAttribute('aria-label', 'Mese');
      months.forEach((name,index) => {
        const option = document.createElement('option');
        option.value = index+1;
        option.textContent = name;
        option.selected = index+1 === visibleMonth;
        monthSelect.append(option);
      });
      const weekdays = document.createElement('div');
      weekdays.className = 'calendar-weekdays';
      ['L','M','M','G','V','S','D'].forEach(name => {
        const item = document.createElement('span'); item.textContent = name; weekdays.append(item);
      });
      const days = document.createElement('div');
      days.className = 'calendar-days';
      const firstDay = (new Date(2000,visibleMonth-1,1).getDay()+6)%7;
      const daysInMonth = new Date(2000,visibleMonth,0).getDate();
      for (let i=0;i<firstDay;i++) {
        const blank = document.createElement('span'); blank.className = 'calendar-blank'; days.append(blank);
      }
      const current = parseDayMonth(input.value);
      for (let day=1;day<=daysInMonth;day++) {
        const button = document.createElement('button');
        button.type = 'button'; button.className = 'calendar-day'; button.textContent = day;
        button.setAttribute('aria-label', `${day} ${months[visibleMonth-1]}`);
        if (current.day === day && current.month === visibleMonth) button.classList.add('is-selected');
        button.addEventListener('click', () => {
          input.value = `${String(day).padStart(2,'0')}/${String(visibleMonth).padStart(2,'0')}`;
          trigger.firstChild.textContent = `${day} ${months[visibleMonth-1].toLowerCase()} `;
          closeCalendar(picker);
          trigger.focus();
        });
        days.append(button);
      }
      monthSelect.addEventListener('change', () => { visibleMonth = Number(monthSelect.value); render(); });
      popover.append(monthSelect, weekdays, days);
    };

    trigger.addEventListener('click', () => {
      const shouldOpen = popover.hidden;
      document.querySelectorAll('[data-date-picker]').forEach(closeCalendar);
      if (shouldOpen) { render(); popover.hidden = false; trigger.setAttribute('aria-expanded','true'); }
    });
  });
  document.addEventListener('click', event => {
    document.querySelectorAll('[data-date-picker]').forEach(picker => {
      if (!picker.contains(event.target)) closeCalendar(picker);
    });
  });
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape') document.querySelectorAll('[data-date-picker]').forEach(closeCalendar);
  });
}
function closeCalendar(picker) {
  picker.querySelector('.calendar-popover').hidden = true;
  picker.querySelector('.date-trigger').setAttribute('aria-expanded','false');
}
function periodLabel(startDate, endDate) {
  if (startDate.code === 101 && endDate.code === 1231) return 'Anno intero';
  return `${startDate.day} ${months[startDate.month-1].toLowerCase()}–${endDate.day} ${months[endDate.month-1].toLowerCase()}`;
}
function format(value) { return value.toLocaleString('it-IT',{minimumFractionDigits:1,maximumFractionDigits:1}); }
function signed(value) { return `${value>=0?'+':'−'}${format(Math.abs(value))}`; }
function setLoading(loading, message='') {
  submitButton.disabled = loading;
  submitButton.querySelector('span').textContent = loading ? 'Analizzo…' : 'Analizza';
  status.classList.remove('error');
  if (message) status.textContent = message;
}
function showError(message) { status.textContent = message; status.classList.add('error'); }

form.requestSubmit();
