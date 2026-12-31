import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const dist = path.resolve(here, '../../frontend/dist/nehli');
const port = Number(process.env.NEHLI_DEMO_PORT || 4178);
const origin = 'http://127.0.0.1:' + port;
const titles = [
  ['Películas', 'El último meridiano', 'film', 2025, 'Una cartógrafa descubre una ruta que cambia el mapa del océano.'],
  ['Películas', 'Órbita de cristal', 'space', 2024, 'Una estación orbital recibe una señal desde un planeta desconocido.'],
  ['Películas', 'La ciudad sumergida', 'city', 2023, 'Dos exploradores siguen las huellas de una ciudad bajo el agua.'],
  ['Películas', 'Horizonte de cobre', 'desert', 2022, 'Una viajera cruza un desierto al caer la tarde.'],
  ['Series', 'Archivo Boreal', 'ice', 2025, 'Un equipo de investigadores estudia anomalías en el norte.'],
  ['Series', 'Señales del puerto', 'harbor', 2024, 'Las vidas de un pequeño puerto se cruzan durante una tormenta.'],
  ['Series', 'La estación de niebla', 'city', 2023, 'Un pueblo aislado recibe una visita inesperada.'],
  ['Anime', 'Jardín de cometas', 'space', 2025, 'Una estudiante cultiva flores que brillan cuando pasan los cometas.'],
  ['Anime', 'Viento de papel', 'desert', 2024, 'Una aprendiz recorre islas guiada por mapas de papel.'],
  ['Anime', 'Luciérnagas del alba', 'ice', 2023, 'Un grupo de amigos protege un bosque luminoso.'],
  ['Anime', 'El tren de las nubes', 'harbor', 2022, 'Un tren viaja entre ciudades suspendidas sobre las nubes.'],
  ['Películas', 'Las luces de Salvia', 'harbor', 2021, 'Una fotógrafa regresa a la costa donde creció.']
];
const albums = [
  ['Atlas nocturno', 'Lena Vela', 'space'], ['Mareas de vidrio', 'Azul Cobalto', 'harbor'],
  ['Desierto lento', 'Nora Cobre', 'desert'], ['Aurora polar', 'Faro Boreal', 'ice'],
  ['Calles de papel', 'Vértice', 'city'], ['Líneas del mar', 'Mar de Fondo', 'film']
];
const palettes = {
  film: ['#10283e','#487d96','#f4bd83','#203c54'],
  space: ['#151c46','#6150a1','#f5a3ce','#252b5b'],
  city: ['#17344b','#3e8890','#f4bc78','#183849'],
  desert: ['#46243e','#bd6256','#ffd18a','#77394c'],
  ice: ['#142e50','#389a9d','#b0f2d5','#204768'],
  harbor: ['#17334d','#5479a8','#ffd09e','#263d66']
};
const esc = s => String(s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&apos;'}[c]));
function art(title, theme, wide = false, subtitle = 'NEHLI STUDIO') {
  const [a,b,c,d] = palettes[theme] || palettes.film;
  const w = wide ? 1200 : 500, h = wide ? 650 : 750;
  const horizon = wide ? 350 : 420;
  const seed = [...title].reduce((n,ch) => n + ch.charCodeAt(0),0);
  const cx = Math.round(w * (.35 + (seed % 31)/100)), cy = Math.round(h*.29);
  const stars = Array.from({length:65},(_,i) => {
    const x=(seed*17+i*137)%w, y=(seed*7+i*83)%horizon;
    return `<circle cx="${x}" cy="${y}" r="${i%5===0?1.8:1}" fill="#fff" opacity="${.22+(i%4)*.13}"/>`;
  }).join('');
  const ridge = (base, amp, step, color, phase) => {
    const pts = Array.from({length:Math.ceil(w/step)+1},(_,i) => `${Math.min(w,i*step)},${Math.round(base+Math.sin(i*1.7+phase)*amp+Math.cos(i*.8+seed)*amp*.5)}`).join(' ');
    return `<polygon points="0,${h} ${pts} ${w},${h}" fill="${color}"/>`;
  };
  const buildings = theme === 'city' || theme === 'harbor'
    ? Array.from({length:22},(_,i) => {
      const x=i*w/22, height=25+(seed*(i+3)*11)%100;
      return `<rect x="${x}" y="${horizon-height}" width="${w/26}" height="${height+12}" fill="${d}"/><path d="M${x+5} ${horizon-height+9}v${height-12}" stroke="${c}" stroke-opacity=".48" stroke-width="2" stroke-dasharray="3 7"/>`;
    }).join('') : '';
  const lines = Array.from({length:12},(_,i) => {
    const y=horizon+30+i*(h-horizon-30)/12;
    return `<path d="M0 ${y} Q${w/2} ${y-15} ${w} ${y}" fill="none" stroke="${c}" stroke-opacity=".17"/>`;
  }).join('');
  const words=title.split(' '), rows=[]; let line='';
  for(const word of words) { if ((line+' '+word).trim().length>19 && line) { rows.push(line); line=word; } else line=(line+' '+word).trim(); }
  if(line) rows.push(line);
  const size=wide?54:34, y=h-(wide?55:48)-(rows.length-1)*size*1.12;
  const label=rows.map((r,i)=>`<text x="${wide?54:32}" y="${y+i*size*1.12}" font-family="Arial,sans-serif" font-weight="700" font-size="${size}" fill="#fff">${esc(r)}</text>`).join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">
  <defs><linearGradient id="sky" x2="0" y2="1"><stop stop-color="${a}"/><stop offset=".65" stop-color="${b}"/><stop offset="1" stop-color="${c}"/></linearGradient>
  <linearGradient id="shade" x2="0" y2="1"><stop stop-color="${a}" stop-opacity="0"/><stop offset="1" stop-color="#08111f" stop-opacity=".96"/></linearGradient>
  <radialGradient id="sun"><stop stop-color="#fff5d8"/><stop offset=".65" stop-color="${c}"/><stop offset="1" stop-color="${c}" stop-opacity=".2"/></radialGradient></defs>
  <path fill="url(#sky)" d="M0 0h${w}v${h}H0z"/>${stars}
  <circle cx="${cx}" cy="${cy}" r="${w*.115}" fill="url(#sun)"/>
  <g fill="none" stroke="${c}" opacity=".36"><ellipse cx="${cx}" cy="${cy}" rx="${w*.19}" ry="${w*.04}" transform="rotate(-20 ${cx} ${cy})"/>
  <ellipse cx="${cx}" cy="${cy}" rx="${w*.22}" ry="${w*.052}" transform="rotate(-20 ${cx} ${cy})"/></g>
  ${ridge(horizon-25,35,w/9,b,1)}${buildings}${ridge(horizon+24,43,w/8,d,2)}
  ${ridge(horizon+85,35,w/7,a,3)}${lines}
  <path fill="url(#shade)" d="M0 ${h*.52}h${w}v${h*.48}H0z"/>
  <text x="${wide?54:32}" y="${y-size-10}" font-family="Arial,sans-serif" font-size="${wide?15:11}" letter-spacing="3" fill="${c}">${esc(subtitle)}</text>
  ${label}</svg>`;
}
const catalog = {};
titles.forEach(([category,title],i) => {
  catalog[category] ??= {};
  const name = title + (category === 'Películas' ? '.mp4' : ' S01E01.mp4');
  catalog[category][title] = {folders:{},videos:[{name,relPath:category+'/'+title+'/'+name,addedAt:Date.UTC(2025,8,20-i)}],thumbnails:[]};
});
const music = albums.map(([title,artist],i) => ({
  id:'album-'+i,title,artist,hasArtwork:true,hasLocalArtwork:true,
  tracks:Array.from({length:5},(_,j)=>({id:'track-'+i+'-'+j,title:['Umbral','Horizonte','Ecos','Luz distante','Regreso'][j],
    artist,disc:1,number:j+1,duration:185+j*23,mime:'audio/mpeg'}))
}));
function json(res, value) { res.writeHead(200,{'Content-Type':'application/json; charset=utf-8'}); res.end(JSON.stringify(value)); }
function svg(res, value) { res.writeHead(200,{'Content-Type':'image/svg+xml; charset=utf-8'}); res.end(value); }
const mime = {'.html':'text/html','.js':'text/javascript','.css':'text/css','.svg':'image/svg+xml','.webp':'image/webp','.png':'image/png','.woff2':'font/woff2','.ico':'image/x-icon','.ttf':'font/ttf','.json':'application/json'};
const server = http.createServer(async (req,res) => {
  const url = new URL(req.url,origin), p = url.pathname;
  try {
    if(p.startsWith('/api/')) {
      if(p === '/api/video/videos') return json(res,catalog);
      if(p === '/api/video/thumbnail' || p === '/api/video/info') {
        const item=titles.find(t=>t[1]===url.searchParams.get('title')) || titles[0];
        if(p.endsWith('/info')) return json(res,{title:item[1],year:item[3],synopsis:item[4],genres:['Aventura','Ciencia ficción'],rating:8.2});
        return svg(res,art(item[1],item[2],false,item[0].toUpperCase()+' · '+item[3]));
      }
      if(p.startsWith('/api/musica/artwork/')) {
        const i=Number(p.split('-').at(-1)), album=albums[i] || albums[0];
        return svg(res,art(album[0],album[2],false,album[1].toUpperCase()));
      }
      if(p.startsWith('/api/trakt/poster/')) {
        const item=titles[Number(p.split('/').at(-1))-1] || titles[0];
        return svg(res,art(item[1],item[2],false,item[0].toUpperCase()+' · '+item[3]));
      }
      if(p === '/api/trakt/explore' && req.method === 'POST') {
        let body=''; for await(const chunk of req) body+=chunk;
        const query=JSON.parse(body || '{}'), type=query.kind || 'movie';
        const items=titles.map((t,i)=>({t,i})).filter(({t})=>t[0]===(type==='show'?'Series':'Películas'))
          .map(({t,i})=>({id:i+1,type,title:t[1],year:t[3],overview:t[4],rating:8.6-i*.1,runtime:type==='movie'?108:45,
            poster:String(i+1),genres:['adventure','science-fiction'],rank:i+1}));
        return json(res,{items,total:items.length,more:false,partial:false});
      }
      if(p === '/api/musica/catalog') return json(res,{albums:music,scanning:false});
      if(p === '/api/musica/collection') return json(res,{
        favorites:['track-0-1','track-2-0','track-3-3','track-5-2'],
        playlists:[
          {id:'list-noche',name:'Noche de vinilo',tracks:['track-0-0','track-0-1','track-4-2','track-1-4','track-3-1']},
          {id:'list-viaje',name:'Carretera y mar',tracks:['track-2-0','track-5-3','track-1-1']}
        ]
      });
      if(p === '/api/musica/history') {
        const now=Date.now();
        return json(res,{
          local:[
            {id:'track-0-1',plays:7,lastPlayed:new Date(now-9*60000).toISOString()},
            {id:'track-2-0',plays:4,lastPlayed:new Date(now-52*60000).toISOString()},
            {id:'track-3-3',plays:12,lastPlayed:new Date(now-5*3600000).toISOString()},
            {id:'track-5-2',plays:2,lastPlayed:new Date(now-2*86400000).toISOString()}
          ],
          youtube:[
            {id:'dQw4w9WgXcQ',artist:'Lena Vela · directo',plays:3,lastPlayed:new Date(now-26*60000).toISOString()},
            {id:'ysz5S6PUM-U',artist:'Azul Cobalto',plays:5,lastPlayed:new Date(now-3*3600000).toISOString()}
          ]
        });
      }
      if(p === '/api/musica/recommendations') return json(res,{
        tracks:[
          {id:'track-0-2',reason:'Porque escuchas Atlas nocturno'},
          {id:'track-2-1',reason:'Similar a tus favoritos'},
          {id:'track-3-4',reason:'Muy repetida esta semana'},
          {id:'track-1-3',reason:'Para seguir la sesión'},
          {id:'track-5-0',reason:'Descubrimiento de tu biblioteca'}
        ],
        youtubeQueries:[],
        heardYoutubeIds:[]
      });
      if(p === '/api/musica/access') return json(res,{allowed:true});
      if(p === '/api/iptv/sources') return json(res,{sources:[{
        id:'lista-demo',name:'Canales de demostración',updatedAt:'2026-12-30T12:00:00.000Z',refreshable:false,
        channels:[
          ['nehli-1','Nehli Uno','General'],['nehli-2','Nehli Cultura','Cultura'],['nehli-3','Nehli Noticias','Noticias'],
          ['nehli-4','Nehli Cine','Cine'],['nehli-5','Nehli Series','Series'],['nehli-6','Nehli Ciencia','Documentales'],
          ['nehli-7','Nehli Música','Música'],['nehli-8','Nehli Infantil','Infantil'],['nehli-9','Nehli Deportes','Deportes'],
          ['nehli-10','Nehli Mundo','Internacional'],['nehli-11','Nehli Archivo','Cultura']
        ].map(([id,name,group])=>({id,name,group,logo:null,tvgId:'',url:'https://example.com/demo.m3u8'}))
      }]});
      if(p === '/api/viewing') return json(res,{autoplay:true,watchlist:[]});
      if(p === '/api/progress') return json(res,[]);
      if(p === '/api/trakt/status' || p === '/api/mal/status') return json(res,{available:false,connected:false});
      if(p === '/api/mal/explore' && req.method === 'POST') {
        const items=titles.filter(t=>t[0]==='Anime').map((t,i)=>({id:i+1,title:t[1],year:String(t[3]),episodes:12,mean:8.1-i*.2,
          cover:origin+'/api/video/thumbnail?title='+encodeURIComponent(t[1]),genres:['Aventura','Ciencia ficción'],genreIds:[2,24],studios:['Estudio Bruma'],format:'tv',airingStatus:'finished_airing'}));
        return json(res,{items,total:items.length,more:false,partial:false});
      }
      if(p.includes('/views') || p.includes('/dismissals') || p.includes('/recommendations')) return json(res,[]);
      if(p.startsWith('/api/progress/')) return json(res,[]);
      return json(res,{});
    }
    const relative=decodeURIComponent(p.startsWith('/nehli/') ? p.slice(7) : p.replace(/^\//,''));
    let file=path.resolve(dist,relative || 'index.html');
    if(!file.startsWith(dist+path.sep) && file!==dist) {res.writeHead(404); return res.end();}
    let data;
    try { data=await fs.readFile(file); }
    catch { file=path.join(dist,'index.html'); data=await fs.readFile(file); }
    const ext=path.extname(file);
    if(ext==='.js' || ext==='.html') {
      let text=data.toString('utf8').replaceAll('http://192.168.1.12:3000',origin).replaceAll('http://localhost:3000',origin);
      if(ext==='.html') {
        const payload=Buffer.from(JSON.stringify({id:1,username:'Demo',role:'admin',jti:'demo',exp:4102444800})).toString('base64url');
        text=text.replace('<head>',`<head><script>sessionStorage.setItem('token','demo.${payload}.demo');</script>`);
      }
      data=Buffer.from(text);
    }
    res.writeHead(200,{'Content-Type':mime[ext] || 'application/octet-stream'}); res.end(data);
  } catch {res.writeHead(500); res.end('Demo no disponible');}
});
server.listen(port,'127.0.0.1',()=>console.log('Demo Nehli: '+origin+'/nehli/browser'));
