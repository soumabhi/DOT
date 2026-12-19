module.exports = {
  readFile: jest.fn(async () => ''),
  writeFile: jest.fn(async () => {}),
  unlink: jest.fn(async () => {}),
  exists: jest.fn(async () => false),
  DocumentDirectoryPath: '/mock-docs',
  CachesDirectoryPath: '/mock-cache',
};
