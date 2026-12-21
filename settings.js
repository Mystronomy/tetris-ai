(() => {
  'use strict';

  // Zero selects the fastest pace the game can confirm. Positive rates are pieces per second.
  const defaults = Object.freeze({
    speed: 0, intelligence: 'deep', strategy: 'survival', jstrisStrategy: 'auto',
    hold: true, hud: false, replay: false
  });
  const profiles = {
    quick:    {depth: 2, beamWidth: 6,  budgetMs: 5},
    balanced: {depth: 4, beamWidth: 18, budgetMs: 14},
    deep:     {depth: 4, beamWidth: 64, budgetMs: 30}
  };
  // A five-piece queue lets Jstris spend more of its budget looking ahead.
  const jstrisProfiles = {
    quick: profiles.quick,
    balanced: {depth: 5, beamWidth: 24, budgetMs: 14},
    deep:     {depth: 6, beamWidth: 40, budgetMs: 22}
  };

  function profile(intelligence, site) {
    return (site === 'Jstris' ? jstrisProfiles : profiles)[intelligence];
  }

  function strategyFor(settings, site, mode) {
    if (site !== 'Jstris') return settings.strategy;
    if (settings.jstrisStrategy !== 'auto') return settings.jstrisStrategy;
    return mode === 'multi' ? 'versus' : 'score';
  }

  function normalize(input) {
    const settings = {...defaults};
    if (Number.isFinite(input.speed) && input.speed >= 0 && input.speed <= 8) {
      settings.speed = Math.round(input.speed * 2) / 2;
    }
    if (Object.hasOwn(profiles, input.intelligence)) settings.intelligence = input.intelligence;
    if (['survival', 'score'].includes(input.strategy)) settings.strategy = input.strategy;
    if (['auto', 'versus', 'survival', 'score'].includes(input.jstrisStrategy)) {
      settings.jstrisStrategy = input.jstrisStrategy;
    }
    if (typeof input.hold === 'boolean') settings.hold = input.hold;
    if (typeof input.hud === 'boolean') settings.hud = input.hud;
    if (typeof input.replay === 'boolean') settings.replay = input.replay;
    return settings;
  }
  async function read() {
    return normalize(await chrome.storage.local.get(defaults));
  }
  globalThis.PilotSettings = Object.freeze({defaults, profiles, profile, strategyFor, normalize, read});
})();
