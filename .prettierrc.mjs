/**

 * @see https://prettier.nodejs.cn/docs/en/configuration.html

 * @type {import("prettier").Config}
 */
const config = {
  tabWidth: 2,
  useTabs: false,
  singleQuote: true,
  semi: true,
  plugins: ['@ianvs/prettier-plugin-sort-imports'],
  importOrder: [
    '<BUILTIN_MODULES>',
    '<THIRD_PARTY_MODULES>',
    '^@/',
    '^[./]',
    '',
    '<TYPES>^(node:)',
    '<TYPES>',
    '<TYPES>^@/',
    '<TYPES>^[.]',
  ],
  importOrderCaseSensitive: true,
};

export default config;
