module.exports = {
  presets: ['module:@react-native/babel-preset'],
  // zod v4 (pulled in by react-native-rag → @langchain/core) uses `export * as ns`.
  plugins: ['@babel/plugin-transform-export-namespace-from'],
};
