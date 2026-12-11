#include <emscripten/bind.h>
#include <libcdr/libcdr.h>
#include <librevenge/librevenge.h>
#include <librevenge-stream/librevenge-stream.h>
#include <cstring>
#include <unicode/udata.h>
#include <unicode/ucnv.h>
#include <stdexcept>
#include <string>
#include <vector>

// Per-instance state lives in a dedicated, terminable Worker.
static librevenge::RVNGStringVector pages;
static std::string docMetaJson = "{}";
static std::string docFormat = "";
static bool exceeded = false;
static std::vector<uint64_t> icuData;

static std::string escapeJson(const char *raw) {
  if (!raw) return "";
  std::string out;
  for (const unsigned char *p = reinterpret_cast<const unsigned char *>(raw); *p; ++p) {
    unsigned char c = *p;
    if (c == '"') out += "\\\"";
    else if (c == '\\') out += "\\\\";
    else if (c == '\b') out += "\\b";
    else if (c == '\f') out += "\\f";
    else if (c == '\n') out += "\\n";
    else if (c == '\r') out += "\\r";
    else if (c == '\t') out += "\\t";
    else if (c < 0x20) {
      char buf[8];
      std::snprintf(buf, sizeof(buf), "\\u%04x", c);
      out += buf;
    } else {
      out += static_cast<char>(c);
    }
  }
  return out;
}

void setIcuData(const std::string &input) {
  icuData.resize((input.size() + 7) / 8);
  std::memcpy(icuData.data(), input.data(), input.size());
  UErrorCode status = U_ZERO_ERROR;
  udata_setCommonData(icuData.data(), &status);
  if (U_FAILURE(status)) throw std::runtime_error("ICU initialization failed");
  UConverter *converter = ucnv_open("windows-936", &status);
  if (U_FAILURE(status) || !converter) throw std::runtime_error("ICU converter missing");
  ucnv_close(converter);
}

class BoundedGenerator : public librevenge::RVNGSVGDrawingGenerator {
  unsigned count = 0;
  size_t bytes = 0;
public:
  BoundedGenerator() : RVNGSVGDrawingGenerator(pages, "") {}
  void setDocumentMetaData(const librevenge::RVNGPropertyList &propList) override {
    RVNGSVGDrawingGenerator::setDocumentMetaData(propList);
    std::string json = "{";
    bool first = true;
    librevenge::RVNGPropertyList::Iter i(propList);
    for (i.rewind(); i.next();) {
      const char *key = i.key();
      const librevenge::RVNGProperty *prop = i();
      if (!key || !prop) continue;
      std::string value = prop->getStr().cstr();
      if (value.empty()) continue;
      if (!first) json += ",";
      first = false;
      json += "\"" + escapeJson(key) + "\":\"" + escapeJson(value.c_str()) + "\"";
    }
    json += "}";
    docMetaJson = json;
  }
  void startPage(const librevenge::RVNGPropertyList &props) override {
    if (++count > 512) { exceeded = true; throw std::length_error("resource-limit"); }
    RVNGSVGDrawingGenerator::startPage(props);
  }
  void endPage() override {
    RVNGSVGDrawingGenerator::endPage();
    size_t pageBytes = std::strlen(pages[pages.size() - 1].cstr());
    bytes += pageBytes;
    if (pageBytes > 16 * 1024 * 1024 || bytes > 64 * 1024 * 1024) { exceeded = true; throw std::length_error("resource-limit"); }
  }
};

int openCorelDraw(const std::string &input) {
  exceeded = false;
  docMetaJson = "{}";
  docFormat = "";
  pages = librevenge::RVNGStringVector();
  librevenge::RVNGStringStream stream(reinterpret_cast<const unsigned char *>(input.data()), input.size());
  BoundedGenerator generator;
  bool parsed = false;
  if (libcdr::CDRDocument::isSupported(&stream)) {
    docFormat = "cdr";
    stream.seek(0, librevenge::RVNG_SEEK_SET);
    parsed = libcdr::CDRDocument::parse(&stream, &generator);
  } else {
    stream.seek(0, librevenge::RVNG_SEEK_SET);
    if (libcdr::CMXDocument::isSupported(&stream)) {
      docFormat = "cmx";
      stream.seek(0, librevenge::RVNG_SEEK_SET);
      parsed = libcdr::CMXDocument::parse(&stream, &generator);
    } else {
      return 0;
    }
  }
  if (!parsed || exceeded) {
    pages = librevenge::RVNGStringVector();
    docMetaJson = "{}";
    docFormat = "";
    return exceeded ? -1 : 0;
  }
  return pages.size();
}

std::string pageSvg(unsigned index) {
  if (index >= pages.size()) return "";
  return pages[index].cstr();
}

std::string documentMeta() {
  return docMetaJson;
}

std::string documentFormat() {
  return docFormat;
}

EMSCRIPTEN_BINDINGS(anyfile_cdr) {
  emscripten::function("setIcuData", &setIcuData);
  emscripten::function("openCorelDraw", &openCorelDraw);
  emscripten::function("pageSvg", &pageSvg);
  emscripten::function("documentMeta", &documentMeta);
  emscripten::function("documentFormat", &documentFormat);
}
