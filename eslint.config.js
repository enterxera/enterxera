import firebaseRulesPlugin from '@firebase/eslint-plugin-security-rules';

export default [
  {
    ignores: ['dist/**/*', '.svelte-kit/**/*', 'node_modules/**/*', 'build/**/*'],
  },
  firebaseRulesPlugin.configs['flat/recommended'],
];
