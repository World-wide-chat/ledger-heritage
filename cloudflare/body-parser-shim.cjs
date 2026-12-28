function unusedParser() {
  return (_request, _response, next) => next();
}

module.exports = {
  json: unusedParser,
  raw: unusedParser,
  text: unusedParser,
  urlencoded: unusedParser,
};
