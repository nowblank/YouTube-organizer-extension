/*
 * YouTube Subscription Organizer - auto-sort.
 *
 * Suggests a folder for each channel, from what the channel says about itself on YouTube: its
 * name, its description and keywords, and the titles of its recent videos. Everything happens in
 * the browser; nothing is sent anywhere. Nothing moves until you've checked the suggestions.
 *
 * A channel can go to:
 *   - one of your folders: when it resembles the channels you already put there, or the folder's
 *     name says what it holds ("Hardware youtubers" -> hardware, GPU, benchmark...);
 *   - a new folder from a short built-in list (Gaming, Tech, Music...), but only when at least
 *     two channels would go there, so it doesn't fill your sidebar with one-channel folders;
 *   - nowhere: when the match is weak it stays in Ungrouped. A wrong guess costs you more than
 *     no guess.
 *
 * Pure logic, no browser APIs.
 */
(function (root, factory) {
  const api = factory(root.YSOTree || (typeof require === 'function' ? require('./tree.js') : null));
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.YSOAutosort = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (T) {
  'use strict';

  // Built-in groups and the words that point to them (weight 1 to 3).
  const CATEGORIES = [
    { key: 'gaming', name: 'Gaming', words: 'game:2 games:2 gaming:3 gamer:3 gameplay:3 playthrough:3 walkthrough:3 letsplay:3 speedrun:3 esports:3 minecraft:3 fortnite:3 roblox:3 valorant:3 gta:2 pokemon:2 nintendo:2 playstation:2 ps5:2 xbox:2 steam:1 rpg:2 fps:1 mmo:2 twitch:1 streamer:2 boss:1 indie:1 zelda:2 mario:2 elden:2 souls:1 warzone:3 apex:1 league:1 legends:1 dota:3 csgo:3 cs2:3 overwatch:3 skyrim:3 retro:1 arcade:2 console:1 controller:1 modded:2 mods:2 survival:1 sims:2 genshin:3 tier:1' },
    { key: 'tech', name: 'Tech & hardware', words: 'tech:3 technology:3 hardware:3 pc:2 gpu:3 cpu:3 nvidia:3 amd:3 intel:3 rtx:3 radeon:3 ryzen:3 benchmark:3 benchmarks:3 build:1 builds:1 motherboard:3 ssd:3 ram:2 laptop:3 laptops:3 smartphone:3 phone:2 phones:2 iphone:3 android:3 samsung:3 apple:2 mac:2 macbook:3 ipad:3 tablet:2 unboxing:3 review:1 reviews:1 gadget:3 gadgets:3 monitor:2 keyboard:2 keyboards:2 mouse:1 headphones:2 earbuds:2 camera:1 linux:3 windows:2 software:2 programming:2 coding:2 computer:3 computers:3 overclocking:3 cooling:2 teardown:3 repair:2 electronics:3 chip:2 chips:2 ai:1 server:2 homelab:3 nas:2 router:2 vr:1 specs:2' },
    { key: 'music', name: 'Music', words: 'music:3 song:3 songs:3 album:3 single:1 lyrics:3 lyric:3 band:3 singer:3 rapper:3 rap:2 hiphop:3 pop:1 rock:2 metal:2 jazz:3 piano:2 guitar:2 drums:2 bass:1 cover:1 covers:2 remix:3 dj:3 beats:2 concert:3 tour:1 vevo:3 records:2 orchestra:3 classical:2 edm:3 lofi:3 producer:1 vocals:2 acoustic:3 karaoke:3 topic:3' },
    { key: 'news', name: 'News & politics', words: 'news:3 breaking:2 politics:3 political:3 election:3 government:2 president:2 minister:2 world:1 report:1 reports:1 journalism:3 journalist:3 headlines:3 live:1 debate:2 policy:2 war:1 economy:2 parliament:3 congress:3 senate:3 analysis:1 tv:1' },
    { key: 'learn', name: 'Science & learning', words: 'science:3 physics:3 chemistry:3 biology:3 math:3 maths:3 mathematics:3 history:3 historical:2 space:2 nasa:3 astronomy:3 engineering:3 explained:2 explainer:2 education:3 educational:3 learn:2 learning:2 lecture:3 lectures:3 course:2 tutorial:2 tutorials:2 university:2 professor:3 documentary:2 philosophy:3 psychology:3 economics:2 geography:3 language:1 languages:2 study:2 experiment:2 experiments:2' },
    { key: 'comedy', name: 'Comedy & entertainment', words: 'comedy:3 funny:3 sketch:3 sketches:3 standup:3 prank:3 pranks:3 vlog:2 vlogs:2 vlogger:2 challenge:2 challenges:2 meme:3 memes:3 reaction:2 reactions:2 react:2 parody:3 skit:3 skits:3 entertainment:2 podcast:1 roast:3 humor:3 humour:3 jokes:3' },
    { key: 'sports', name: 'Sports', words: 'sports:3 sport:3 football:3 soccer:3 nba:3 nfl:3 basketball:3 cricket:3 tennis:3 golf:3 baseball:3 mlb:3 hockey:3 nhl:3 f1:3 formula:2 racing:2 ufc:3 mma:3 boxing:3 wrestling:3 wwe:3 highlights:2 match:1 league:1 premier:2 olympics:3 athlete:2 cycling:2 running:1 marathon:2' },
    { key: 'food', name: 'Food & cooking', words: 'food:3 cooking:3 cook:3 recipe:3 recipes:3 kitchen:3 chef:3 baking:3 bake:2 restaurant:3 eat:1 eating:2 mukbang:3 bbq:3 grill:2 dessert:3 meal:2 meals:2 vegan:2 street:1 taste:2 tasting:2 coffee:2' },
    { key: 'travel', name: 'Travel', words: 'travel:3 traveling:3 travelling:3 trip:2 tour:1 country:1 countries:2 city:1 cities:2 explore:1 exploring:2 adventure:2 backpacking:3 hotel:2 flight:2 flights:2 airline:3 airport:2 abroad:2 visit:1 visiting:2 vanlife:3 hiking:2 camping:2' },
    { key: 'cars', name: 'Cars & vehicles', words: 'car:3 cars:3 automotive:3 auto:2 vehicle:2 vehicles:2 engine:2 motorcycle:3 motorcycles:3 bike:1 truck:2 trucks:2 drift:3 drifting:3 supercar:3 supercars:3 ev:2 tesla:2 porsche:3 bmw:3 ferrari:3 mechanic:3 garage:2 driving:2 drive:1 offroad:3' },
    { key: 'fitness', name: 'Fitness & health', words: 'fitness:3 workout:3 workouts:3 gym:3 exercise:3 training:2 bodybuilding:3 muscle:3 yoga:3 health:2 healthy:2 diet:2 nutrition:3 weight:1 strength:2 cardio:3 running:1 meditation:3 physio:3 stretching:3' },
    { key: 'film', name: 'Film & TV', words: 'movie:3 movies:3 film:3 films:3 cinema:3 trailer:3 trailers:3 series:1 tv:1 show:1 episode:2 episodes:2 anime:3 netflix:3 marvel:3 dc:1 review:1 critic:2 essay:1 animation:2 animated:2 cartoon:2 cartoons:2 director:2' },
    { key: 'diy', name: 'DIY & making', words: 'diy:3 maker:3 making:2 woodworking:3 woodwork:3 workshop:3 tools:2 tool:1 build:1 building:2 craft:3 crafts:3 crafting:3 3d:2 printing:2 printer:2 restoration:3 restore:2 renovation:3 home:1 garden:3 gardening:3 sewing:3 knitting:3 metalworking:3 welding:3 arduino:3 raspberry:2 electronics:1' },
    { key: 'money', name: 'Money & business', words: 'money:3 finance:3 financial:3 investing:3 investment:3 invest:3 stocks:3 stock:2 trading:3 crypto:3 bitcoin:3 business:3 entrepreneur:3 startup:3 marketing:2 economy:2 personal:1 budget:2 income:2 wealth:3 real:1 estate:1 career:2 productivity:2' },
    { key: 'official', name: 'Official channels', words: 'official:3 vevo:2 brand:2 company:2 corporation:3 inc:2 ltd:2 studios:2 studio:1 network:2 channel:1 verified:1 press:2 announcements:3 products:2' }
  ].map((c) => {
    const words = {};
    for (const pair of c.words.split(/\s+/)) {
      const [w, n] = pair.split(':');
      words[w] = Number(n) || 1;
    }
    return { key: c.key, name: c.name, words };
  });

  const STOP = new Set(('a an and are as at be but by for from has have i in is it its me my of on or our so that the this to was we were will with you your new video videos channel youtube subscribe watch my our here all more what how why when who this best top first one two get just like out up do not no now day week year years 2023 2024 2025 2026 2027 vs part ep full ').split(/\s+/).filter(Boolean));

  /** Words of a text: lower case, accents removed, short and common words dropped. */
  function tokenize(text) {
    const s = String(text || '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
    const out = [];
    for (let w of s.split(/[^\p{L}\p{N}]+/u)) {
      if (w.length < 2 || STOP.has(w) || /^\d+$/.test(w) && w.length > 2) continue;
      if (w.length > 4 && w.endsWith('s') && !w.endsWith('ss')) out.push(w.slice(0, -1));
      out.push(w);
    }
    return out;
  }

  /** Word counts describing one channel, its name weighted most. */
  function channelDoc(channel, about) {
    const counts = new Map();
    const add = (text, weight) => { for (const w of tokenize(text)) counts.set(w, (counts.get(w) || 0) + weight); };
    if (channel) {
      add(channel.t, 3);
      if (channel.h) add(channel.h.replace(/^@/, '').replace(/([a-z])([A-Z])/g, '$1 $2'), 1);
      if (/ - topic$/i.test(channel.t || '')) counts.set('topic', (counts.get('topic') || 0) + 3);
    }
    if (about) {
      add(about.k, 2);
      add(about.d, 1);
      for (const v of about.v || []) add(v, 1);
    }
    return counts;
  }

  function categoryFor(words) {
    // The built-in group a folder's name points to, if any ("Hardware youtubers" -> Tech & hardware).
    let best = null, bestScore = 0;
    for (const c of CATEGORIES) {
      let s = 0;
      for (const w of words) s += c.words[w] || 0;
      if (s > bestScore) { best = c; bestScore = s; }
    }
    return bestScore >= 2 ? best : null;
  }

  /**
   * Where each channel could go. `opts`:
   *   tree, channels ({ id: { t, h } }), about ({ id: { d, k, v: [video titles] } }),
   *   ids: channels to sort (usually Ungrouped),
   * Returns { suggestions: [{ id, to, score, why: [words] }], unsure: [{ id, to?, score }] },
   * where `to` is { folder: id } or { create: categoryKey, name }.
   */
  function suggest(opts) {
    const tree = opts.tree;
    const channels = opts.channels || {};
    const about = opts.about || {};
    const docs = new Map();
    const docOf = (id) => {
      if (!docs.has(id)) docs.set(id, channelDoc(channels[id], about[id]));
      return docs.get(id);
    };

    // How common each word is among all known channels, so "video" or "channel" count for little.
    const all = new Set([...opts.ids, ...T.channelIndex(tree).keys()]);
    const df = new Map();
    for (const id of all) for (const w of docOf(id).keys()) df.set(w, (df.get(w) || 0) + 1);
    const N = Math.max(all.size, 1);
    const idf = (w) => Math.log(1 + N / (1 + (df.get(w) || 0)));

    // Each possible destination as weighted words.
    const targets = [];
    const coveredCategories = new Set();
    for (const f of T.flatten(tree)) {
      const folder = tree.folders[f.id];
      const nameWords = tokenize(folder.name);
      const weights = new Map();
      const bump = (w, n) => weights.set(w, (weights.get(w) || 0) + n);
      for (const w of nameWords) bump(w, 3);
      const cat = categoryFor(nameWords);
      if (cat) { coveredCategories.add(cat.key); for (const [w, n] of Object.entries(cat.words)) bump(w, n); }
      // What the channels already in it have in common.
      const members = [...T.channelsUnder(tree, f.id)];
      if (members.length) {
        const sum = new Map();
        for (const id of members) {
          const d = docOf(id);
          const seen = new Set();
          for (const w of d.keys()) if (!seen.has(w)) { seen.add(w); sum.set(w, (sum.get(w) || 0) + 1); }
        }
        // Words shared by at least two members (or the only member), weighted by how telling they
        // are. A folder with one or two channels says less about itself than one with ten.
        const trust = Math.min(1, members.length / 4);
        for (const [w, n] of sum) {
          if (members.length > 1 && n < 2) continue;
          bump(w, Math.min(3, (n / members.length) * 3 * trust * Math.min(1.5, idf(w) / 2)));
        }
      }
      if (weights.size) targets.push({ to: { folder: f.id }, name: folder.name, depth: f.depth, weights });
    }
    for (const c of CATEGORIES) {
      if (coveredCategories.has(c.key)) continue;
      targets.push({ to: { create: c.key, name: c.name }, name: c.name, weights: new Map(Object.entries(c.words)) });
    }

    const results = [];
    for (const id of opts.ids) {
      const d = docOf(id);
      const total = [...d.values()].reduce((a, b) => a + b, 0) || 1;
      const scored = targets.map((t) => {
        let s = 0;
        const why = [];
        let strongWord = false;
        for (const [w, n] of d) {
          const tw = t.weights.get(w);
          if (!tw) continue;
          const part = Math.min(n, 4) * tw * Math.min(2, idf(w));
          s += part;
          why.push([w, part]);
          if (tw >= 3) strongWord = true;
        }
        // Long descriptions mention many things; scale so a few strong words decide.
        s = s / Math.sqrt(total / 8 + 1);
        // Prefer deeper (more specific) folders a little when they tie.
        if (t.depth) s *= 1 + 0.05 * t.depth;
        // One weak word alone (a name like "Pixel Quest") is not enough to decide.
        const enough = why.length >= 2 || strongWord;
        return { t, s, enough, why: why.sort((a, b) => b[1] - a[1]).slice(0, 3).map((x) => x[0]) };
      }).sort((a, b) => b.s - a.s);
      const best = scored[0], second = scored[1];
      const strong = best && best.enough && best.s >= 3 && (!second || best.s >= second.s * 1.35);
      results.push({ id, best, strong });
    }

    // New folders only where at least two channels would go.
    const newCount = new Map();
    for (const r of results) if (r.strong && r.best.t.to.create) newCount.set(r.best.t.to.create, (newCount.get(r.best.t.to.create) || 0) + 1);
    const suggestions = [], unsure = [];
    for (const r of results) {
      const to = r.best ? r.best.t.to : null;
      const ok = r.strong && (!to.create || newCount.get(to.create) >= 2);
      if (ok) suggestions.push({ id: r.id, to, score: Math.round(r.best.s * 10) / 10, why: r.best.why });
      else unsure.push({ id: r.id, to: r.best && r.best.s > 0 ? to : null, score: r.best ? Math.round(r.best.s * 10) / 10 : 0 });
    }
    return { suggestions, unsure };
  }

  /**
   * Makes the chosen moves in one go (so one Undo takes them all back). `moves` is a list of
   * { id, to } as from suggest(), possibly changed by you. New folders are made at the top level.
   */
  function apply(tree, moves) {
    const made = {};
    let n = 0;
    for (const m of moves) {
      if (!m || !m.to) continue;
      let folder = m.to.folder;
      if (m.to.create) {
        if (!made[m.to.create]) made[m.to.create] = T.addFolder(tree, m.to.name || m.to.create);
        folder = made[m.to.create];
      }
      if (folder && tree.folders[folder]) { T.moveChannel(tree, m.id, folder, null); n++; }
    }
    return n;
  }

  return { CATEGORIES, tokenize, channelDoc, suggest, apply };
});
