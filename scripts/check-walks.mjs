// Exercise the shipped scoring app under a project Pages path on a static server.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { chromium } from 'playwright';
import { readFile, mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = fileURLToPath(new URL('../', import.meta.url)),
  dist = path.join(root, 'dist/pages');
const browser = await chromium.launch();
const projectPath = '/olis-pitany-menna-autolla/';
const server = createServer(async (req, res) => {
  const pathname = new URL(req.url, 'http://localhost').pathname;
  if (!pathname.startsWith(projectPath)) {
    res.writeHead(404).end();
    return;
  }
  try {
    const file = path.join(dist, pathname.slice(projectPath.length) || 'index.html');
    const bytes = await readFile(file);
    const types = {
      '.js': 'text/javascript',
      '.html': 'text/html',
      '.css': 'text/css',
      '.json': 'application/json',
      '.woff2': 'font/woff2'
    };
    res
      .writeHead(200, { 'content-type': types[path.extname(file)] || 'application/octet-stream' })
      .end(bytes);
  } catch {
    res.writeHead(404).end();
  }
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const url = 'http://127.0.0.1:' + server.address().port + projectPath;
const ready = (page) => page.waitForSelector('body[data-ready="true"]');
try {
  await mkdir(path.join(root, 'artifacts'), { recursive: true });
  const context = await browser.newContext({ locale: 'fi-FI', viewport: { width: 1440, height: 980 } });
  context.setDefaultTimeout(120000);
  const weeklyContext=await browser.newContext({locale:'en-US',viewport:{width:1360,height:900}});
  try {
    const page=await weeklyContext.newPage();
    const errors=[];
    page.on('pageerror',error=>errors.push(error.message));
    await page.goto(url);
    await ready(page);
    const count=page.locator('#week-within-total');
    const expectCount=value=>page.waitForFunction(n=>document.querySelector('#week-within-total').textContent===n,value);
    await expectCount('83,412');
    assert(await page.locator('#score-settings').isHidden());
    assert(await page.locator('#export-score').isHidden());
    assert(await page.locator('#area-button').isHidden());
    const mapBlueMatches=expected=> {
      const canvas=document.querySelector('#score-map canvas'), ctx=canvas.getContext('2d');
      const pixels=ctx.getImageData(0,0,canvas.width,canvas.height).data;
      for(let i=0;i<pixels.length;i+=4)
        if(pixels[i]===48 && pixels[i+1]===71 && pixels[i+2]===173) return expected;
      return !expected;
    };
    await page.waitForFunction(mapBlueMatches,true);
    await page.locator('#week-range').press('Home');await expectCount('0');
    await page.waitForFunction(mapBlueMatches,false);
    await page.locator('#week-budget').fill('120');await page.locator('#week-budget').press('Tab');
    await expectCount('83,412');
    const cutoff = page.getByRole('button', { name: 'Cutoff', exact: true });
    const histogram = page.getByRole('button', { name: 'Histogram scale', exact: true });
    assert.equal(await cutoff.getAttribute('aria-pressed'), 'true');
    assert.equal(await page.locator('#week-trips input:visible').count(), 12);
    assert.equal(await page.getByRole('spinbutton', {name:'Pharmacy', exact:true}).inputValue(), '0');
    await histogram.click();
    // The canvas and bars use the same shades on either side of the budget.
    const histogramOnMap = () => {
      const shades = new Set([...document.querySelectorAll('.week-bar i')].map(bar =>
        getComputedStyle(bar).backgroundColor.match(/[0-9]+/g).slice(0, 3).join(',')));
      const canvas = document.querySelector('#score-map canvas');
      const pixels = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data;
      const seen = new Set();
      for (let i = 0; i < pixels.length; i += 4) {
        const rgb = pixels[i] + ',' + pixels[i + 1] + ',' + pixels[i + 2];
        if (shades.has(rgb)) seen.add(rgb);
        if (seen.size >= 6) return true;
      }
      return false;
    };
    await page.waitForFunction(histogramOnMap);
    await page.locator('#week-range').press('Home'); await expectCount('0');
    await page.waitForFunction(histogramOnMap);
    await page.reload(); await ready(page);
    assert.equal(await histogram.getAttribute('aria-pressed'), 'true');
    assert.match(await page.locator('#week-map-high').innerText(), /min/);
    await page.getByRole('button',{name:'Kilometres',exact:true}).click();
    await page.waitForFunction(() => document.querySelector('#week-map-high').textContent.endsWith('km'));
    await page.getByRole('button',{name:'Minutes',exact:true}).click();
    await cutoff.click();
    await page.locator('#week-budget').fill('120'); await page.locator('#week-budget').press('Tab');
    await expectCount('83,412');
    const profile=page.getByRole('combobox',{name:'My week',exact:true});
    assert.equal(await profile.inputValue(),'rail-two');
    assert.equal(await page.getByRole('radio').count(),4);
    assert(await page.getByRole('radio',{name:'Steady walk 4.8 km/h',exact:true}).isChecked());
    for (const [id,count] of [['rail-five','38,292'],['bus-five','125,315'],['school','44,167'],
      ['daycare','40,806'],['local','118,220'],['outdoors','58,513'],['rail-two','83,412']]) {
      await profile.selectOption(id);
      await expectCount(count);
    }
    const moreRail=page.getByRole('button',{name:'Add one trip · Train, metro or tram'});
    for(let i=0;i<3;i++) await moreRail.click();
    await expectCount('38,292');
    assert.equal(await profile.inputValue(),'custom');
    await profile.selectOption('local');await expectCount('118,220');
    await page.reload();await ready(page);
    assert.equal(await profile.inputValue(),'local');
    await profile.selectOption('custom');await expectCount('38,292');
    await page.getByRole('button',{name:'Kilometres',exact:true}).click();
    await page.waitForFunction(()=>Number(document.querySelector('#week-budget').value)===9.6);
    await expectCount('38,292');
    await page.getByRole('radio',{name:'Slow stroll'}).check();
    await expectCount('38,292');
    await page.getByRole('button',{name:'Minutes',exact:true}).click();
    await page.waitForFunction(()=>Number(document.querySelector('#week-budget').value)===240);
    await page.getByRole('radio',{name:'Brisk walk'}).check();
    await page.waitForFunction(()=>document.querySelector('#week-within-total').textContent!=='38,292');
    await page.goto(url+'?building=101591241T');
    await ready(page);
    assert(await page.locator('#week-selected').isVisible());
    assert.match(await page.locator('#home-dist').innerText(),/min.*m/);
    const range=page.locator('#week-range');
    await range.focus(); await range.press('Home');
    await expectCount('0');
    const bounds=await range.boundingBox();
    await page.mouse.move(bounds.x+2,bounds.y+bounds.height/2);
    await page.mouse.down();await page.mouse.move(bounds.x+bounds.width*.6,bounds.y+bounds.height/2);await page.mouse.up();
    await page.waitForFunction(()=>Number(document.querySelector('#week-budget').value)>0);
    const before=await count.innerText();
    await page.reload();await ready(page);await expectCount(before);
    await page.getByRole('link',{name:'Geek mode', exact:true}).click();await ready(page);
    assert.equal(new URL(page.url()).searchParams.get('geek'), '1');
    assert(await page.locator('#week-chart').isHidden());
    assert(await page.locator('#profile').isVisible());
    await page.click('#version-link');await ready(page);await expectCount(before);
    await page.setViewportSize({width:390,height:844});
    await page.selectOption('#language','fi');await ready(page);
    assert.equal(await page.locator('html').getAttribute('lang'),'fi');
    assert.equal(await page.locator('#week-trips input:visible').count(),12);
    assert(await page.locator('#week-chart').isVisible());
    const viikko=page.getByRole('combobox',{name:'Oma viikko',exact:true});
    assert(await viikko.isVisible());
    await viikko.selectOption('daycare');
    assert.equal(await page.locator('#week-trips input:visible').count(),12);
    await page.locator('#week-edit-trips').click();
    assert(await page.getByRole('radio',{name:'Reippaasti 6 km/h',exact:true}).isChecked());
    assert.match(await page.locator('#week-trips').innerText(),/Päiväkoti/);
    await page.getByRole('radio',{name:'Tasaista tahtia 4,8 km/h',exact:true}).check();
    assert.equal(await viikko.inputValue(),'daycare');
    const park = page.getByRole('spinbutton',{name:'Puisto',exact:true});
    assert.equal(await park.inputValue(), '0');
    await park.fill('7'); await park.press('Tab');
    await page.waitForFunction(() => document.querySelector('#week-profile').value === 'custom');
    await page.getByRole('button',{name:'Vähennä yksi matka · Puisto',exact:true}).click();
    await page.waitForFunction(() => document.querySelector('#week-trips input[aria-label="Puisto"]').value === '6');
    await viikko.selectOption('local');
    await page.waitForFunction(() => document.querySelector('#week-trips input[aria-label="Puisto"]').value === '0');
    await viikko.selectOption('custom');
    await page.waitForFunction(() => document.querySelector('#week-trips input[aria-label="Puisto"]').value === '6');
    assert(await page.getByRole('link',{name:'Nörttitila',exact:true}).isVisible());
    await page.setViewportSize({width:320,height:740});
    assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    await page.locator('#week-show-chart').click();
    assert(await page.locator('#week-chart').evaluate(el => el.getBoundingClientRect().top < 80));
    await page.click('#sites-mode');await page.locator('#week-chart').waitFor({state:'hidden'});
    assert(await page.locator('#week-targets').isHidden());
    assert(await page.locator('#week-map-colours').isHidden());
    await page.click('#homes-mode');await page.locator('#week-chart').waitFor();
    assert.deepEqual(errors,[]);
  } finally {await weeklyContext.close();}
  // Share using the actual clipboard, then open the link over independent saved settings.
  const sender = await browser.newContext({locale:'en-US', permissions:['clipboard-read','clipboard-write']});
  const receiver = await browser.newContext({locale:'en-US'});
  try {
    const from = await sender.newPage(), to = await receiver.newPage();
    await to.goto(url); await ready(to);
    await to.selectOption('#week-profile','school');
    await to.waitForFunction(() => JSON.parse(localStorage.getItem('espoo-weekly-walks-v1')).profile === 'school');
    const saved = await to.evaluate(() => JSON.stringify({...localStorage}));
    await from.goto(url + '?lang=fi&building=101591241T'); await ready(from);
    await from.getByRole('spinbutton',{name:'Kirjasto',exact:true}).fill('4');
    await from.getByRole('radio',{name:'Hiljalleen 2,4 km/h'}).check();
    await from.click('#week-unit-km'); await from.click('#week-colour-histogram');
    const route = from.locator('#route-choices .route-choice').filter({hasText:/Ruokakau/}).first();
    await route.click();
    await from.click('#s-plus');
    await from.getByRole('button',{name:'Jaa kartta',exact:true}).click();
    const link = await from.locator('#share-url').inputValue();
    const q = new URL(link).searchParams;
    assert.equal(q.get('week'),'g3.r2.l4');
    assert.equal(q.get('building'),'101591241T');
    assert.equal(q.get('route'),'grocery');
    assert(q.has('v') && link.length < url.length + 135);
    await from.getByRole('button',{name:'Kopioi linkki'}).click();
    await from.waitForFunction(() => document.querySelector('#share-status').textContent === 'Linkki kopioitu');
    assert.equal(await from.evaluate(() => navigator.clipboard.readText()), link);
    await to.goto(link); await ready(to);
    assert.equal(await to.locator('html').getAttribute('lang'),'fi');
    assert.equal(await to.getByRole('spinbutton',{name:'Kirjasto',exact:true}).inputValue(),'4');
    assert.equal(await to.locator('#week-colour-histogram').getAttribute('aria-pressed'),'true');
    assert.equal(await to.locator('#week-unit-km').getAttribute('aria-pressed'),'true');
    assert.equal(await to.locator('#summary-score').innerText(),await from.locator('#summary-score').innerText());
    assert.equal(await to.locator('#week-within-total').innerText(),await from.locator('#week-within-total').innerText());
    await to.locator('#route-choices button[aria-pressed=true]').waitFor();
    assert.match(await to.locator('#route-choices button[aria-pressed=true]').innerText(),/Ruokakau/);
    await to.click('#share-map');
    const reshared = new URL(await to.locator('#share-url').inputValue());
    assert.equal(reshared.searchParams.get('v'), q.get('v'));
    await to.click('#share-close');
    await to.selectOption('#week-profile','daycare');
    assert.equal(await to.evaluate(() => JSON.stringify({...localStorage})), saved);
    await to.getByRole('link',{name:'Espoo jalan · Etusivu'}).click(); await ready(to);
    assert.equal(new URL(to.url()).search, '?lang=fi');
    assert.equal(await to.locator('#week-profile').inputValue(),'school');

    await from.click('#share-close');
    await from.click('#sites-mode'); await from.locator('#site-search').waitFor();
    await from.selectOption('#business-category','library');
    await from.selectOption('#score-limit','350');
    await from.locator('#site-search').fill('Tapiola');
    await from.waitForFunction(() => [...document.querySelector('#site-list').options].some(o => /Tapiola/i.test(o.text)));
    const site = await from.locator('#site-list option').filter({hasText:/Tapiola/i}).first().getAttribute('value');
    await from.selectOption('#site-list', site);
    await from.click('#toggle-site');
    await from.click('#share-map');
    await to.goto(await from.locator('#share-url').inputValue()); await ready(to);
    assert(await to.locator('#week-chart').isHidden());
    assert.equal(await to.locator('#business-category').inputValue(),'library');
    assert.equal(await to.locator('#site-list').inputValue(), site);
    assert.equal(await to.locator('#score-limit').inputValue(),'350');
    assert.match(await to.locator('#toggle-site').innerText(), /Poista/);
    // A sender can also include inactive addresses and the personal week saved behind a preset.
    await from.evaluate(async () => {
      const { project } = await import('./atlas/spatial.js');
      const personal = JSON.parse(localStorage.getItem('espoo-city-preferences-v2'));
      personal.jobs = [
        { id:'work1', name:'Office A', lon:24.83, lat:60.18, weight:4 },
        { id:'work2', name:'Office B', lon:24.828, lat:60.185, weight:1 }
      ];
      localStorage.setItem('espoo-city-preferences-v2', JSON.stringify(personal));
      const city = JSON.parse(localStorage.getItem('espoo-city-settings'));
      Object.assign(city, { weeklyMode:'homes', includeCustom:true,
        custom:[{id:'placed-training', category:'custom', name:'Practice', point:project([24.82,60.18])}] });
      localStorage.setItem('espoo-city-settings',JSON.stringify(city));
      localStorage.setItem('espoo-weekly-walks-v1',JSON.stringify({profile:'rail-two',
        trips:{grocery:3,rail:2}, customTrips:{work1:5,work2:1,custom:4,library:3}}));
    });
    await from.goto(url + '?lang=en'); await ready(from);
    await from.click('#share-map');
    assert.equal(new URL(await from.locator('#share-url').inputValue()).searchParams.has('work1'), false);
    await from.getByRole('checkbox',{name:'Include all saved places and weekly trips'}).check();
    await to.goto(await from.locator('#share-url').inputValue()); await ready(to);
    assert.equal(await to.locator('#week-profile').inputValue(),'rail-two');
    await to.selectOption('#week-profile','custom');
    for (const [label, count] of [['Office A','5'],['Office B','1'],['My places','4'],['Library','3']])
      await to.waitForFunction(([name, value]) => [...document.querySelectorAll('#week-trips input')].some(input => input.ariaLabel === name && input.value === value), [label, count]);
    await to.waitForFunction(() => !document.querySelector('#week-chart-body').hidden);
    await to.click('#share-map');
    assert(await to.locator('#share-private').isVisible());
    const resharedPlaces = new URL(await to.locator('#share-url').inputValue()).searchParams;
    assert.equal(resharedPlaces.get('work1'), '24.83,60.18,Office A');
    assert(resharedPlaces.get('place').includes('Practice'));
    await to.click('#share-close');
    await to.getByRole('checkbox',{name:'Include my places in this week'}).uncheck();
    await to.waitForFunction(() => document.querySelector('#week-trips input[aria-label="My places"]').disabled);
    await to.click('#share-map');
    const paused = await to.locator('#share-url').inputValue();
    await to.goto(paused); await ready(to);
    const myPlaces = to.getByRole('spinbutton',{name:'My places',exact:true});
    assert(await myPlaces.isDisabled());
    assert.equal(await myPlaces.inputValue(),'4');
    await to.getByRole('checkbox',{name:'Include my places in this week'}).check();
    await to.waitForFunction(() => !document.querySelector('#week-trips input[aria-label="My places"]').disabled);

    await to.goto(url + '?geek=1'); await ready(to);
    assert(await to.locator('#share-map').isHidden());
  } finally { await sender.close(); await receiver.close(); }
  // Legacy scoring preferences continue to migrate in Geek mode.
  const savedContext = await browser.newContext({ locale: 'en-US' });
  savedContext.setDefaultTimeout(120000);
  try {
    const example = await savedContext.newPage();
    await example.goto(url + '?pro=1');
    await ready(example);
    assert.equal(new URL(example.url()).searchParams.get('geek'), '1');
    assert.equal(new URL(example.url()).searchParams.has('pro'), false);
    await example.selectOption('#profile', 'family');
    await example.evaluate(() => {
      const key = 'espoo-walk-preferences-v1';
      const prefs = JSON.parse(localStorage.getItem('espoo-city-preferences-v2'));
      localStorage.removeItem('espoo-city-preferences-v2');
      const { primary, lowerSecondary, upperSecondary, ...rest } = prefs.weights;
      localStorage.setItem(key, JSON.stringify({ ...prefs, rule: 'smooth', weights: { ...rest, school: 5 } }));
    });
    for (const [id, expected] of [
      ['101591243V', '45.6'],
      ['101591241T', '44.8']
    ]) {
      await example.goto(url + '?geek=1&building=' + id);
      await ready(example);
      assert.equal(await example.inputValue('#profile'), 'family');
      assert.equal(await example.inputValue('#rule'), 'smooth');
      assert.equal(
        await example.locator('#summary-score').textContent(),
        'Mapped walking access · ' + expected + ' / 100'
      );
    }
    await example.goto(url + '?geek=1&building=101572353H');
    await ready(example);
    await example.waitForSelector('.route-choice');
    assert.match(await example.locator('#home-description').innerText(), /Estimated first leg/);
    await example.waitForFunction(() => document.querySelectorAll('.route-choice').length === 12);
    assert.match(await example.locator('#home-dist').innerText(), /465 m/);
    assert.equal(await example.locator('.school-stages').isHidden(), true);
    assert.equal(await example.getByRole('slider', { name: 'Schools', exact: true }).inputValue(), '5');
    await example.locator('.school-toggle').click();
    for (const [name, weight] of [['Primary school (grades 1–6)', '2'], ['Lower secondary school (grades 7–9)', '2'], ['General upper secondary school', '1']]) {
      const slider = example.getByRole('slider', { name, exact: true });
      assert(await slider.isVisible());
      assert.equal(await slider.inputValue(), weight);
      assert((await example.locator('#route-choices').innerText()).includes(name));
    }
    await example.locator('#recreation-title').click();
    assert(await example.locator('.recreation-priorities').evaluate(el => el.open));
    await example.locator('#recreation-results > details').first().waitFor();
    assert(await example.locator('#recreation-results > details').first().evaluate(el => el.open));
    await example.waitForSelector('#recreation-results a');
    assert.match(await example.locator('#recreation-results').textContent(), /Mellsten.*lakeshore.*Oittaa.*park/is);
    await example.locator('#calc-title').click();
    await example.locator('#cell-title').click();
    const before = await example.locator('#calc-total').innerText();
    const cellBefore = await example.locator('#cell-total').innerText();
    await example.selectOption('#calc-category', 'grocery');
    await example.selectOption('#calc-importance', '0');
    await example.waitForFunction(previous => document.querySelector('#calc-total').textContent !== previous, before);
    assert.equal(await example.getByRole('slider', {name: 'Groceries', exact: true}).inputValue(), '0');
    assert.deepEqual(await example.locator('#calc-rows tr').first().locator('td').allTextContents().then(a => a.slice(-2)), ['0', '0']);
    assert.notEqual(await example.locator('#cell-total').innerText(), cellBefore);
    await example.selectOption('#profile', 'family');
    const school = example.getByRole('slider', { name: 'Primary school (grades 1–6)', exact: true });
    await example.waitForFunction(() => document.querySelector('.school-stages input').value === '1');
    await school.press('ArrowRight');
    const prefs = () => example.evaluate(() => JSON.parse(localStorage.getItem('espoo-city-preferences-v2')));
    assert.deepEqual((await prefs()).schoolShares, [2, 1, 1]);
    assert.equal((await prefs()).weights.primary, 2.5);
    await example.selectOption('#calc-category', 'schools');
    await example.selectOption('#calc-importance', '4');
    assert.equal((await prefs()).weights.primary, 2);
    await example.reload();
    await ready(example);
    assert.deepEqual((await prefs()).schoolShares, [2, 1, 1]);
    await example.selectOption('#profile', 'family');
    assert.equal((await prefs()).weights.primary, 5 / 3);
    await example.locator('#building-inspector summary').click();
    await example.waitForFunction(() =>
      document.querySelector('#building-facts').textContent.includes('485712527')
    );
    // Zoom out around the selected home and inspect the cell itself.
    const gridMap = example.locator('#score-map canvas');
    for (let i = 0; i < 6; i++) await gridMap.press('-');
    await gridMap.press('Enter');
    await example.waitForFunction(() => document.querySelector('#reading-link').hash === '#cell-calculation');
    await example.click('#reading-link');
    assert(await example.locator('#cell-total').isVisible());
    assert.match(await example.locator('#map-title').innerText(), /250 m grid cell/i);
    // Check a real mixed tile and a tile without any Everyday scores at grid zoom.
    for (const [id, included, total] of [['1042483278',41,45], ['103254568H',0,2]]) {
      await example.goto(url + '?geek=1&building=' + id + '&lang=en');
      await ready(example);
      await example.selectOption('#profile','everyday');
      await example.selectOption('#colour-mode','fixed');
      await example.waitForFunction(([n,t]) => document.querySelector('#cell-total').textContent.includes(n+' / '+t+' apartments included'), [included,total]);
      for (let i = 0; i < 6; i++) await gridMap.press('-');
      await gridMap.press('Enter');
      if (included) {
        await example.waitForFunction(() => document.querySelector('#map-title').textContent.includes('250 m grid cell'));
        assert.match(await example.locator('#summary-score').innerText(), /16\.5/);
        assert.match(await example.locator('#area-mean').innerText(), /41 \/ 45/);
      } else {
        await example.waitForFunction(() => document.querySelector('#cell-calculation').hidden);
      }
    }
    // A first visit on a phone exposes lookup and the map, with secondary choices one tap away.
    await example.setViewportSize({ width: 390, height: 844 });
    await example.goto(url + '?geek=1&lang=fi');
    await ready(example);
    assert.equal(await example.locator('#map-options').evaluate(el => el.open), false);
    assert.equal(await example.locator('#register-query').isVisible(), true);
    assert((await example.locator('#score-map').boundingBox()).y < 844 * .42);
    await example.locator('#map-options summary').first().click();
    await example.selectOption('#profile', 'family');
    await example.locator('#map-options summary').first().click();
    assert.match(await example.locator('#options-current').innerText(), /500 m/);
    await example.fill('#register-query', 'Otakuja 4');
    await example.locator('#register-query').press('Enter');
    await example.waitForFunction(() => document.getElementById('register-status').textContent &&
      !document.getElementById('register-status').textContent.includes('Haetaan'));
    const match = example.locator('#register-matches button').filter({ hasText: '101572353H' });
    if (await match.count()) await match.click();
    await example.waitForURL(/building=101572353H/);
    await example.waitForFunction(() => document.getElementById('map-title').textContent === 'Otakuja 4');
    await example.click('#reading-link');
    assert.equal(await example.locator(':focus').getAttribute('id'), 'home-reading');
    await example.click('#sites-mode');
    await example.waitForSelector('#site-search');
    await example.fill('#site-search', 'Sellon kirjasto');
    await example.click('#reading-link');
    assert.equal(await example.locator(':focus').getAttribute('id'), 'site-reading');
    assert.match(await example.locator('#rank-rows').innerText(), /Sellon kirjasto/);
    await example.setViewportSize({ width: 1280, height: 800 });
    await example.waitForSelector('#business-category');
    await example.fill('#site-search', 'Tapiolan koulu ja lukio');
    for (const level of ['lowerSecondary', 'upperSecondary']) {
      await example.selectOption('#business-category', level);
      await example.waitForFunction(() => document.querySelectorAll('#rank-rows tr').length === 1 &&
        document.querySelector('#rank-rows').textContent.includes('Tapiolan koulu ja lukio'));
    }
    await example.selectOption('#business-category', 'primary');
    await example.waitForFunction(() => document.querySelector('#rank-rows').childElementCount === 0);
    await example.goto(url + '?geek=1&building=101591241T');
    await ready(example);
    await example.selectOption('#rule','threshold');
    await example.waitForFunction(()=>document.querySelector('#summary-score').textContent.includes('9.5 / 100'));
    await ready(example);
    assert.equal(await example.inputValue('#rule'), 'threshold');
    await example.locator('#rule-help-title').click();
    assert.match(await example.locator('#rule-threshold-help').innerText(), /firm maximum/);
    assert.equal(await example.locator('#summary-score').textContent(), 'Mapped walking access · 9.5 / 100');
    await example.goto(url + '?geek=1&building=101843289C&lang=fi');
    await ready(example);
    await example.locator('#calc-title').click();
    await example.locator('#rule-help-title').click();
    assert.match(await example.locator('#rule-smooth-help').innerText(), /arkikävelyihin/);
    assert.match(await example.locator('#rule-threshold-help').innerText(), /ehdottomaan enimmäismatkaan/);
    assert.match(await example.locator('#rule-decay-help').innerText(), /lyhyempi matka on parempi/);
    const fixedBenchmark = await example.locator('#benchmark-preview').innerText();
    assert.match(fixedBenchmark, /espoo_everyday_v1.*15.*15–99,4/);
    await example.selectOption('#profile', 'everyday');
    assert.equal(await example.locator('#benchmark-preview').innerText(), fixedBenchmark);
    await example.waitForFunction(() => /41,7\s*%/.test(document.querySelector('#calc-rows tr')?.innerText));
    await example.goto(url + '?geek=1&building=101843289C&lang=fi');
    await ready(example);
    assert.equal(await example.locator('#rule-help').isHidden(), false);
    assert.equal(await example.locator('#benchmark-preview').getAttribute('hidden'), null);
    await example.locator('#recreation-title').click();
    const parkRoute = example.locator('#route-choices button').filter({ hasText: 'Lähin tarkistettu puisto' });
    await parkRoute.click();
    assert.equal(await parkRoute.getAttribute('aria-pressed'), 'true');
    assert.match(await parkRoute.innerText(), /571 m/);
    await parkRoute.press('Space');
    assert.equal(await parkRoute.getAttribute('aria-pressed'), 'false');
    const park = example.locator('#recreation-results summary').filter({ hasText: 'Lähin tarkistettu puisto' });
    await park.waitFor();
    assert.match(await park.innerText(), /Oittaan Angry Birds -puisto.*571 m/s);
    const lake = example.locator('#recreation-results > details').nth(1);
    assert(await lake.evaluate(el => el.open));
    for (const [activity, name, walk] of [
      ['path', 'Oittaan rantapolku', '512 m'],
      ['bathing', 'Oittaan uimaranta', '549 m']
    ]) {
      await example.selectOption('#shore-activity', activity);
      assert((await lake.locator(':scope > summary').innerText()).includes(name));
      assert((await lake.locator(':scope > summary').innerText()).includes(walk));
      await lake.getByRole('button', { name: new RegExp(name) }).first().click();
      const route = example.locator('#route-choices button').filter({ hasText: name });
      await route.waitFor();
      assert((await route.innerText()).includes(walk));
      assert.equal(await example.locator('#route-choices button').count(), 1);
      const shoreKey = await example.locator('#shore-map-key').innerText();
      assert.equal(shoreKey.includes('Katkoviiva'), activity === 'path');
      assert.match(shoreKey, /rantaviivaan linnuntietä: \d+ m/);
      await example.click('#service-routes');
      await example.waitForFunction(() => document.querySelectorAll('#route-choices button').length > 1);
    }
    await example.selectOption('#colour-mode', 'fixed');
    await example.locator('#calc-title').click();
    await example.selectOption('#calc-category', 'lake');
    const originalScore = await example.locator('#summary-score').textContent();
    await example.selectOption('#calc-importance', '5');
    await example.waitForFunction(before => document.querySelector('#summary-score').textContent !== before, originalScore);
    const lakeRow = example.locator('#home-dist tr').filter({ hasText: 'Lähin kulku järvenrantaan' });
    assert.match(await lakeRow.innerText(), /Oittaan uimaranta/);
    assert.equal(await lakeRow.locator('td').last().innerText(), '5');
    await example.click('#sites-mode');
    await example.selectOption('#business-category', 'lake');
    assert.equal(await example.inputValue('#site-shore-activity'), 'bathing');
    await example.waitForFunction(() => document.querySelectorAll('#rank-rows tr').length === 12);
    await example.selectOption('#site-shore-activity', 'path');
    await example.waitForFunction(() => document.querySelector('#rank-rows').textContent.includes('Oittaan rantapolku'));
    assert.match(await example.locator('#rank-rows').innerText(), /Oittaan rantapolku/);
    await example.selectOption('#business-category', 'park');
    await example.waitForFunction(() => document.querySelector('#rank-meta').textContent.includes('319'));
    assert(await example.locator('#site-shore-activity').isHidden());
    await example.click('#homes-mode');
    await example.locator('#recreation-title').waitFor();
    assert.equal(await example.inputValue('#shore-activity'), 'path');
    assert.equal(await example.inputValue('#priority-shore-activity'), 'path');
    await example.click('#sites-mode');
    await example.selectOption('#business-category', 'sea');
    await example.selectOption('#site-shore-activity', 'bathing');
    await example.fill('#site-search', 'Matinkylän uimaranta');
    const beach = example.locator('#rank-rows button').filter({ hasText: 'Matinkylän uimaranta' });
    await beach.click();
    await example.waitForFunction(() => document.querySelector('#site-detail').textContent.includes('asuntoa kävelyetäisyydellä'));
    assert.match(await example.locator('#summary-score').innerText(), /Matinkylän uimaranta/);
    await example.goto(url + '?geek=1&building=101119332X&lang=en');
    await ready(example);
    await example.locator('#recreation-title').click();
    await example.locator('#recreation-results summary').first().waitFor();
    assert.match(await lake.locator(':scope > summary').innerText(), /No mapped walking route to these places/);
    assert.equal(await example.locator('#recreation-results button').count(), 0);
    for (const [home, beachName, walk, note] of [
      ['1010805264', 'Sorvalammen uimaranta', '643 m', '125 m walking lane'],
      ['101090006X', 'Myllyjärven uimaranta (etelä)', '687 m', '40 m of estimated walking'],
    ]) {
      await example.goto(url + '?geek=1&lang=en&building=' + home);
      await ready(example);
      await example.locator('#recreation-title').click();
      await example.selectOption('#shore-activity', 'bathing');
      const lakes = example.locator('#recreation-results > details').nth(1);
      await lakes.locator(':scope > summary').waitFor();
      const show = lakes.getByRole('button', { name: 'Show route · ' + beachName, exact: false }).first();
      if (!await show.isVisible()) await lakes.locator('details > summary').click();
      await show.click();
      await example.waitForFunction(([name, distance, evidence]) =>
        document.querySelector('#route-choices').textContent.includes(name) &&
        document.querySelector('#route-choices').textContent.includes(distance) &&
        document.querySelector('#shore-map-key').textContent.includes(evidence), [beachName, walk, note]);
      assert.match(await example.locator('#shore-map-key').innerText(), /shoreline, in a straight line: \d+ m/);
      await example.locator('#score-map canvas').screenshot({ path: path.join(root, 'artifacts', 'beach-' + home + '.png') });
    }
  } finally {
    await savedContext.close();
  }
  const p = await context.newPage(),
    errors = [],
    outside = [];
  p.on('pageerror', (e) => errors.push(e.message));
  context.on('request', (r) => {
    if (r.url().startsWith('https:')) outside.push(r.url());
  });
  // Read the transform actually painted by the map, including its centre and scale.
  await p.addInitScript(() => {
    const transform = CanvasRenderingContext2D.prototype.setTransform;
    CanvasRenderingContext2D.prototype.setTransform = function (...args) {
      if (this.canvas.closest('#score-map') && args[3] < 0) window.mapCamera = args.slice();
      return transform.apply(this, args);
    };
  });
  const camera = () =>
    p.evaluate(async () => {
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      return window.mapCamera;
    });
  await p.goto(url + '?geek=1');
  await ready(p);
  assert.equal(await p.locator('html').getAttribute('lang'), 'fi');
  const attribution = p.locator('.map-credits').filter({ has: p.getByText('© OpenStreetMap contributors', { exact: true }) });
  assert(await attribution.isVisible());
  const sourceLink = attribution.getByRole('link', { name: 'Aineistot ja lisenssit' });
  const notice = await context.newPage();
  await notice.goto(new URL(await sourceLink.getAttribute('href'), p.url()).href);
  await notice.getByRole('heading', { name: 'Kartta-aineistot ja lisenssit' }).waitFor();
  await notice.selectOption('#language', 'en');
  await notice.getByRole('heading', { name: 'Map data and licences' }).waitFor();
  assert.equal(await notice.getByRole('link', { name: 'Download the walking graph' }).getAttribute('href'), './atlas/espoo-walk.bin.gz');
  await notice.close();
  assert.match(await p.locator('#place-title').innerText(), /KOKO ESPOO/);
  assert.equal(await p.locator('#city-district option').count(), 57);
  assert.equal(await p.locator('#headline').textContent(), 'Olis pitäny mennä autolla?');
  assert.equal(
    await p.locator('#subtitle').textContent(),
    'Katso, mihin kodista pääsee kävellen Espoossa.'
  );
  assert.equal(await p.inputValue('#rule'), 'smooth');
  assert.equal(await p.inputValue('#colour-mode'), 'fixed');
  assert((await p.locator('#colour-key .swatch').count()) > 3);
  const baselineMean = await p.locator('#area-mean').innerText();
  await p.selectOption('#colour-mode', 'fixed');
  await p.waitForFunction(() => document.getElementById('colour-key').textContent.includes('>80–100'));
  assert.equal(await p.locator('#area-mean').innerText(), baselineMean);
  await p.selectOption('#colour-mode', 'relative');
  await p.selectOption('#city-district', { label: 'Leppävaara' });
  await p.waitForFunction(() => document.querySelector('#home-list').options.length > 1);
  assert.equal(await p.locator('#area-button').isVisible(), true);
  assert.equal(await p.locator('#area-dialog').count(), 1);
  const geekUrl = new URL(p.url());
  geekUrl.searchParams.set('geek', '1');
  await p.goto(geekUrl.href);
  await ready(p);
  await p.getByRole('button', { name: 'Rajaa tutkimusalue' }).click();
  await p.waitForFunction(
    () => document.querySelector('#area-district').selectedOptions[0]?.text === 'Leppävaara'
  );
  await p.click('#area-close');
  assert.deepEqual(outside, []);
  await p.selectOption('#home-list', { index: 1 });
  await p.waitForSelector('.route-choice');
  assert.match(await p.locator('#route-choices').innerText(), /Ruokakaupat/);
  const rankedScore = await p.locator('#summary-score').textContent();
  const rawScore = await p.locator('#area-mean').textContent();
  assert.match(rankedScore, /^Espoon prosenttipiste/);
  assert.match(rawScore, /Kartoitettujen reittien pisteet/);
  await p.selectOption('#colour-mode', 'fixed');
  await p.waitForFunction(() => document.querySelector('#summary-score').textContent.startsWith('Kartoitettujen reittien pisteet'));
  assert.match(await p.locator('#area-mean').textContent(),/Mahdollinen pisteväli/);
  await p.selectOption('#colour-mode', 'relative');
  await p.locator('.route-choice').first().click();
  assert.equal(await p.locator('.route-choice').first().getAttribute('aria-pressed'), 'true');
  await p.click('#s-plus');
  const magnified = await camera();
  assert(magnified?.length === 6);
  await p.locator('#score-map canvas').click();
  assert.deepEqual(await camera(), magnified, 'Selecting a building preserves the viewport');
  await p.locator('.route-choice').first().click();
  assert.deepEqual(await camera(), magnified, 'Toggling a route preserves the viewport');
  const buildingUrl = p.url();
  await p.reload();
  await ready(p);
  await p.waitForSelector('.route-choice');
  assert.equal(p.url(), buildingUrl);
  await p.selectOption('#language', 'en');
  await p.waitForURL(/lang=en/);
  await ready(p);
  await p.waitForSelector('.route-choice');
  await p.waitForFunction(() => document.querySelector('#route-choices').textContent.includes('Nearest mapped lakeshore access'));
  const distances = await p
    .locator('#home-dist tr')
    .evaluateAll((rows) => rows.map((row) => [row.cells[0].textContent, row.cells[2].textContent]));
  for (const [name, walk] of distances)
    if (walk !== 'No mapped route')
      assert((await p.locator('#route-choices').innerText()).includes(name + ' · ' + walk));
  await p.locator('#building-inspector summary').click();
  await p.waitForFunction(() =>
    document.querySelector('#building-facts').textContent.includes('Recorded apartments')
  );
  assert.match(await p.locator('#building-facts').innerText(), /Recorded apartments/);
  assert(await p.locator('#score-settings').evaluate((el) => el.open));
  assert.equal(await p.getByRole('slider', { name: 'Bus stops', exact: true }).count(), 1);
  assert.equal(await p.getByRole('slider', { name: 'Rail, metro and tram' }).count(), 1);
  const inspection = await context.newPage();
  await inspection.goto(url + '?geek=1&lang=en');
  await ready(inspection);
  await inspection.fill('#register-query', 'Bistervägen 8 A, 02150 Esbo');
  await inspection.click('#register-find');
  await inspection.waitForURL(/building=101562533R/);
  await inspection.waitForFunction(() =>
    document.querySelector('#building-facts').textContent.includes('482 m²')
  );
  await inspection.click('#reading-link');
  assert(await inspection.locator('#building-inspector').evaluate((el) => el.open));
  assert.match(await inspection.locator('#building-facts').innerText(), /Outside the residential/);
  assert.equal(await inspection.locator('#home-dist tr').count(), 0);
  await inspection.reload();
  await ready(inspection);
  await inspection.waitForFunction(() =>
    document.querySelector('#building-facts').textContent.includes('101562533R')
  );
  await inspection.close();
  assert.deepEqual(outside, []);
  const cityJob = p.locator('[data-job=work1]');
  await p.click('#open-jobs');
  await cityJob.locator('.job-query').fill('Entresse');
  await cityJob.locator('.lat').fill('60.203636');
  await cityJob.locator('.lon').fill('24.657864');
  await cityJob.locator('.use').click();
  await p.waitForFunction(() => document.querySelector('#route-choices').textContent.includes('Workplace 1'));
  const check = await browser.newContext({storageState: await context.storageState()});
  try {
    const home = await check.newPage();
    await home.goto(url + '?geek=1&lang=en&building=101843289C');
    await ready(home);
    await home.selectOption('#colour-mode', 'evidence');
    await home.waitForFunction(() => document.querySelector('#map-legend').textContent.includes('width in points'));
    await home.locator('#calculation summary').click();
    const categories = await home.locator('#calc-category option').evaluateAll(opts => opts.map(o => o.value));
    assert(categories.includes('work1'));
    for (const key of categories.filter(k => k !== 'work1')) {
      await home.selectOption('#calc-category', key);
      await home.selectOption('#calc-importance', '0');
    }
    await home.waitForFunction(() => document.querySelector('#map-legend').textContent.includes('Only this workplace'));
    await home.selectOption('#calc-category','work1');
    await home.selectOption('#calc-importance','0');
    await home.waitForFunction(() => document.querySelector('#summary-score').textContent === 'Scoring off');
    assert(await home.locator('.map-key').isHidden());
    assert(await home.locator('#route-controls').isHidden());
    assert.equal(await home.locator('[data-job="work1"] .job-weight').inputValue(), '0');
    assert(await home.locator('#work-limit').isHidden());
    assert.match(await home.locator('#map-legend').textContent(),/importance above zero/);
    await home.reload();
    await ready(home);
    assert(await home.locator('.map-key').isHidden());
    await home.click('#sites-mode');
    await home.locator('.map-key').waitFor({state:'visible'});
    await home.click('#homes-mode');
    await home.locator('.map-key').waitFor({state:'hidden'});
    await home.selectOption('#profile','everyday');
    await home.waitForFunction(() => !document.querySelector('.map-key').hidden &&
      document.querySelector('#summary-score').textContent.includes('Possible score range'));
    assert.equal(await home.locator('#colour-mode').inputValue(), 'evidence');
    assert.equal(await home.locator('#route-choices button').filter({hasText:'Workplace 1'}).count(), 0);
  } finally { await check.close(); }
  const commute = await p.locator('#home-dist tr').last().locator('td').nth(2).textContent();
  assert((await p.locator('#route-choices').innerText()).includes('Workplace 1 · ' + commute));
  await p.setViewportSize({ width: 390, height: 844 });
  assert(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await p.locator('.route-choice').last().click();
  await p.click('#fit-routes');
  await cityJob.locator('.clear').click();
  await p.setViewportSize({ width: 1440, height: 980 });
  const pinCamera = await camera();
  await p.click('#drop-home');
  await p.locator('#score-map canvas').press('Enter');
  assert.deepEqual(await camera(), pinCamera, 'Placing a home preserves the viewport');
  await p.waitForSelector('#calc-title');
  await p.locator('#calc-title').click();
  assert(await p.locator('#calc-total').isVisible());
  assert(await p.locator('#cell-calculation').isHidden());
  await p.locator('#recreation-title').click();
  await p.selectOption('#shore-activity', 'path');
  const pinSea = p.locator('#recreation-results > details').first();
  assert(await pinSea.evaluate(el => el.open));
  await pinSea.getByRole('button').first().click();
  await p.waitForFunction(() => document.querySelectorAll('#route-choices button').length === 1 &&
    document.querySelector('#shore-map-key').textContent.includes('waterside path'));
  await p.click('#sites-mode');
  await p.fill('#site-search', 'Sellon kirjasto');
  await p.waitForFunction(() => document.querySelector('#rank-rows').textContent.includes('1,686'));
  await p.locator('#rank-rows button').first().click();
  await p.waitForFunction(() =>
    document.querySelector('#site-detail').textContent.includes('1,686 apartments')
  );
  await p.click('#s-plus');
  const siteCamera = await camera();
  await p.locator('#score-map canvas').click();
  assert.deepEqual(await camera(), siteCamera, 'Selecting a service preserves the viewport');
  await p.click('#toggle-site');
  await p.waitForFunction(() => document.querySelector('#portfolio').textContent.includes('1,686'));
  await p.click('#scope-link');
  await p.waitForURL(/view=reference/);
  await ready(p);
  assert.match(await p.locator('#service-state').innerText(), /217/);
  assert.deepEqual(outside, []);

  assert.match(await p.locator('#headline').textContent(), /Should’ve taken the car/);
  assert(await p.locator('#score-settings').evaluate((el) => el.open));
  await p.selectOption('#colour-mode', 'fixed');
  await p.selectOption('#rule', 'threshold');
  await p.selectOption('#profile', 'family');
  await p.locator('#weights input').evaluateAll((inputs) =>
    inputs.forEach((input) => {
      input.value = 0;
      input.dispatchEvent(new Event('input', { bubbles: true }));
    })
  );
  await p.waitForFunction(() => document.querySelector('#home-score').textContent.endsWith('— / 100'));
  assert.equal(await p.inputValue('#profile'), 'custom');
  assert.match(await p.locator('#calc-total').textContent(), /Total importance 0/);
  assert.match(await p.locator('#area-mean').innerText(), /—/);
  await p.click('#open-jobs');
  let addressQueries = 0;
  await p.route('https://api.hel.fi/**', (route) => {
    addressQueries++;
    return route.fulfill({
      json: {
        results: [
          {
            object_type: 'address',
            municipality: { id: 'espoo' },
            location: { type: 'Point', coordinates: [24.657864, 60.203636] },
            name: { fi: 'Entresse' }
          }
        ]
      }
    });
  });
  const first = p.locator('.job-row').nth(0),
    second = p.locator('.job-row').nth(1);
  await first.locator('.job-query').fill('Entresse');
  assert.equal(addressQueries, 0);
  await first.locator('.find').click();
  await first.locator('.address-results button').click();
  await first.locator('.use').click();
  await second.locator('.job-query').fill('Kalajärvi');
  await second.locator('.lon').fill('24.739182');
  await second.locator('.lat').fill('60.306084');
  await second.locator('.use').click();
  await p.waitForFunction(
    () =>
      document.querySelector('#home-dist').textContent.includes('Kalajärvi') &&
      !document.querySelector('#export-score').disabled
  );
  await p.selectOption('#home-list', 'B-009b4fe43e50');
  await p.waitForFunction(() => document.querySelector('#route-choices').textContent.includes('Kalajärvi'));
  assert.match(await p.locator('#route-choices').innerText(), /17 km/);
  await p.selectOption('#work-limit', '10000');
  await second.locator('.job-weight').selectOption('1');
  await p.waitForFunction(() => document.querySelector('#home-score').textContent.endsWith('75 / 100'));
  assert.deepEqual(await p.locator('#calc-rows tr').last().locator('td').allTextContents().then(a => a.slice(-2)), ['1', '0']);
  assert.match(await p.locator('#home-dist').innerText(), /9.9 km/);
  assert.match(await p.locator('#home-dist').innerText(), /17 km/);
  await p.selectOption('#rule', 'decay');
  assert.equal(await p.locator('#home-score').innerText(), 'Walking access · 1 / 100');
  await p.click('#drop-home');
  await p.locator('#score-map canvas').press('Enter');
  assert.equal(await p.inputValue('#home-list'), 'point');
  await p.selectOption('#profile', 'student');
  await p.screenshot({ path: path.join(root, 'artifacts/walks-home.png') });
  await p.click('#sites-mode');
  await p.selectOption('#business-category', 'grocery');
  assert((await p.locator('#rank-rows tr').count()) > 0);
  await p.click('#toggle-site');
  await p.fill('#site-name', 'Test bakery');
  await p.click('#drop-site');
  await p.locator('#score-map canvas').press('Enter');
  assert.equal(await p.inputValue('#business-category'), 'custom');
  await p.click('#toggle-site');
  await p.getByRole('button', { name: 'Move or rename this point' }).click();
  await p.fill('#site-name', 'Bakery entrance');
  await p.locator('#score-map canvas').press('ArrowRight');
  await p.locator('#score-map canvas').press('Enter');
  assert.match(await p.locator('#site-list').innerText(), /Bakery entrance/);
  await p.locator('#portfolio input').check();
  assert.match(await p.locator('#portfolio').innerText(), /2 locations/);
  const download = p.waitForEvent('download');
  await p.click('#export-score');
  const exported = JSON.parse(await readFile(await (await download).path(), 'utf8'));
  assert.match(exported.dataLicenceNotice, /\/data-sources\.html$/);
  assert.equal(exported.workplaces.length, 2);
  assert.equal(exported.workplaces[1].weight, 1);
  const home = exported.homes.find((v) => v.id === 'B-009b4fe43e50');
  assert.equal(home.workplaces.work1, 9863079);
  assert.equal(home.workplaces.work2, 17021569);
  assert.equal(exported.areaScore.totalUnits, 5482);
  assert.equal(exported.areaScore.scoredUnits, 5482);
  assert(
    Math.abs(exported.areaScore.mean - exported.homes.reduce((n, b) => n + b.units * b.score, 0) / 5482) <
      1e-8
  );
  assert.equal(exported.portfolio.length, 2);
  assert(exported.combined.buildingUnits <= 5482);
  assert(exported.testHome.score >= 0);
  await p.selectOption('#business-category', 'all');
  await p.screenshot({ path: path.join(root, 'artifacts/walks-sites.png') });
  await p.reload();
  await ready(p);
  assert.match(await p.locator('#portfolio').innerText(), /2 locations/);
  await p.click('#area-button');
  await p.waitForFunction(() => document.querySelector('#area-district').options.length === 57);
  await p.selectOption('#area-district', { label: 'Leppävaara' });
  await p.selectOption('#area-size', '750');
  await p.check('#area-estimate');
  let builds = 0;
  await p.route('https://kartat.espoo.fi/**', (route) => {
    builds++;
    const [w, s] = new URL(route.request().url()).searchParams.get('BBOX').split(',').map(Number);
    const b = (id, dx, units) =>
      '<gml:featureMember><GIS:Rakennukset><GIS:PYSYVARAKENNUSTUNNUS>' +
      id +
      '</GIS:PYSYVARAKENNUSTUNNUS><GIS:KAYTTOTARKOITUS_KOODI>0121</GIS:KAYTTOTARKOITUS_KOODI>' +
      units +
      '<GIS:KERROSALA>800</GIS:KERROSALA><GIS:Geometry><gml:Point srsName="EPSG:3879"><gml:coordinates>' +
      (w + dx) +
      ',' +
      (s + 350) +
      '</gml:coordinates></gml:Point></GIS:Geometry></GIS:Rakennukset></gml:featureMember>';
    return route.fulfill({
      contentType: 'application/xml',
      body:
        '<wfs:FeatureCollection xmlns:wfs="http://www.opengis.net/wfs" xmlns:GIS="http://www.tekla.com/schemas/GIS" xmlns:gml="http://www.opengis.net/gml" numberOfFeatures="2">' +
        b('Recorded', 350, '<GIS:HUONEISTOT>12</GIS:HUONEISTOT>') +
        b('Estimated', 375, '') +
        '</wfs:FeatureCollection>'
    });
  });
  await p.click('#build-area');
  await p.waitForURL(/area=espoo-/);
  await ready(p);
  assert.equal(builds, 1);
  assert.match(await p.locator('#source-info').innerText(), /12 recorded, 10 estimated/);
  assert.match(await p.locator('#place-title').innerText(), /LEPPÄVAARA/);
  assert.equal(await p.locator('#profile').inputValue(), 'student');
  assert.match(await p.locator('#home-description').innerText(), /point record/);
  await p.waitForFunction(() => document.querySelector('#jobs-status').textContent.includes('espoo-walk-'));
  assert.match(await p.locator('#home-dist').innerText(), /Kalajärvi/);
  assert.match(await p.locator('#service-state').innerText(), /Destination review 2026-11-27 · OSM day care 2026/);
  await p.setViewportSize({ width: 390, height: 860 });
  assert(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await p.reload();
  await ready(p);
  assert.match(p.url(), /area=espoo-/);
  await p.locator('#map-options > summary').click();
  await p.click('#open-jobs');
  await second.locator('.clear').click();
  await p.waitForFunction(() => !document.querySelector('#home-dist').textContent.includes('Kalajärvi'));
  await second.locator('.lon').fill('24.94');
  await second.locator('.lat').fill('60.17');
  await second.locator('.use').click();
  await p.waitForFunction(() =>
    document
      .querySelector('[data-job="work2"] .job-feedback')
      .textContent.includes('Choose a workplace in Espoo')
  );
  assert(await second.locator('.clear').isDisabled());
  assert.deepEqual(errors, []);
  assert(
    outside.every((s) => s.startsWith('https://kartat.espoo.fi/') || s.startsWith('https://api.hel.fi/'))
  );
  console.log(
    'Weekly walks, both map colour modes, shared maps, Geek mode scoring, workplaces, destinations and saved studies passed under the GitHub Pages project path in Finnish and English.'
  );
} finally {
  await browser.close();
  server.close();
}
