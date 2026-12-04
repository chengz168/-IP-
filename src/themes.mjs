import themeOptions from '../server/themes.json' with {type:'json'};

export const supportedThemeIds=themeOptions.map(([id])=>id);
export {themeOptions};
