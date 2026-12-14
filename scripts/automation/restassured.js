/**
 * QA's Daily Helper - Rest Assured (API) project generator
 *
 *   B.restAssured.normalizeApi(raw)          -> clean API configuration object
 *   B.restAssured.validateApi(api, others)   -> { errors:[], warnings:[] }
 *   B.restAssured.buildProject(apis, opts)   -> { files:[{path, content}], testCount, baseUrl }
 *
 * The project is generated deterministically from the user's API configurations (no AI):
 * endpoints, methods, headers, query parameters, authentication, request bodies and assertions
 * are written exactly as configured. Nothing is invented: secrets are never written; the
 * generated code reads them from environment variables / -D system properties at run time.
 *
 * Stack: Java 11+, Maven, Rest Assured 5, TestNG 7, Jackson, Log4j 2.
 */
(function () {
  'use strict';
  const B = (self.BSFH = self.BSFH || {});

  const PKG = 'com.qa.api';
  const PKG_PATH = 'com/qa/api';
  const SECRET_HEADER = /^(authorization|proxy-authorization|cookie|x-api-key|api[-_]?key|x-auth-token|token)$/i;

  /* ======================= configuration model ======================= */
  const kv = (list) => (Array.isArray(list) ? list : [])
    .map((r) => ({ key: String((r && r.key) || '').trim(), value: String((r && r.value) || '') }))
    .filter((r) => r.key || r.value);

  function normalizeApi(raw) {
    const r = raw && typeof raw === 'object' ? raw : {};
    const auth = r.auth && typeof r.auth === 'object' ? r.auth : {};
    const val = r.validation && typeof r.validation === 'object' ? r.validation : {};
    return {
      id: String(r.id || ''),
      name: String(r.name || '').trim().slice(0, 80),
      method: B.HTTP_METHODS.includes(String(r.method || '').toUpperCase()) ? String(r.method).toUpperCase() : 'GET',
      endpoint: String(r.endpoint || '').trim(),
      headers: kv(r.headers),
      query: kv(r.query),
      auth: {
        type: B.AUTH_TYPES.some((a) => a.id === auth.type) ? auth.type : 'none',
        tokenEnv: String(auth.tokenEnv || 'API_TOKEN').trim(),
        usernameEnv: String(auth.usernameEnv || 'API_USERNAME').trim(),
        passwordEnv: String(auth.passwordEnv || 'API_PASSWORD').trim(),
        headerName: String(auth.headerName || 'x-api-key').trim(),
        keyEnv: String(auth.keyEnv || 'API_KEY').trim()
      },
      bodyType: ['none', 'json', 'xml'].includes(r.bodyType) ? r.bodyType : 'none',
      body: String(r.body || ''),
      expectedStatus: String(r.expectedStatus === undefined || r.expectedStatus === null ? '200' : r.expectedStatus).trim(),
      validation: {
        contentType: String(val.contentType || '').trim(),
        maxResponseMs: String(val.maxResponseMs || '').trim(),
        bodyContains: String(val.bodyContains || '')
      },
      assertions: (Array.isArray(r.assertions) ? r.assertions : [])
        .map((a) => ({ path: String((a && a.path) || '').trim(), operator: String((a && a.operator) || 'equals'), expected: String((a && a.expected) === undefined || (a && a.expected) === null ? '' : a.expected) }))
        .filter((a) => a.path || a.expected),
      selected: r.selected !== false,
      updatedAt: r.updatedAt || null
    };
  }

  /** Path placeholders like {id} in an endpoint. */
  const pathParamsOf = (endpoint) => [...new Set((String(endpoint).match(/\{([A-Za-z_][\w-]*)\}/g) || []).map((m) => m.slice(1, -1)))];

  /** Returns '' when the body is valid for its type, otherwise an error message. */
  function validateBody(type, body) {
    const t = String(body || '').trim();
    if (type === 'none' || !t) return '';
    if (type === 'json') {
      try { JSON.parse(t); return ''; } catch (e) { return 'Request body is not valid JSON: ' + e.message; }
    }
    if (type === 'xml') {
      if (typeof DOMParser === 'undefined') return /^<[\s\S]*>$/.test(t) ? '' : 'Request body is not valid XML.';
      const doc = new DOMParser().parseFromString(t, 'application/xml');
      const err = doc.getElementsByTagName('parsererror')[0];
      return err ? 'Request body is not valid XML: ' + (err.textContent || '').split('\n')[0].slice(0, 200) : '';
    }
    return '';
  }

  /** Validates one API. others = the other saved APIs (for duplicate names). */
  function validateApi(api, others) {
    const a = normalizeApi(api);
    const errors = [];
    const warnings = [];
    if (!a.name) errors.push('API Name is required.');
    else if (!/^[A-Za-z][A-Za-z0-9 _-]*$/.test(a.name)) errors.push('API Name must start with a letter and use only letters, numbers, spaces, "-" or "_".');
    else if ((others || []).some((o) => o.id !== a.id && className(o.name) === className(a.name))) errors.push(`Another API already uses the name "${a.name}" (or one that makes the same Java class).`);
    if (!a.endpoint) errors.push('API Endpoint is required.');
    else if (!/^https?:\/\/[^\s/?#]+[^\s]*$/i.test(a.endpoint)) errors.push('API Endpoint must be a full URL starting with http:// or https:// (for example https://api.example.com/v1/users).');
    if (!/^\d{3}$/.test(a.expectedStatus) || +a.expectedStatus < 100 || +a.expectedStatus > 599) errors.push('Expected HTTP Status Code must be a number between 100 and 599.');
    a.headers.forEach((h, i) => {
      if (!/^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/.test(h.key)) errors.push(`Header ${i + 1}: "${h.key || '(empty)'}" is not a valid header name.`);
      if (SECRET_HEADER.test(h.key) && h.value.trim()) warnings.push(`Header "${h.key}" contains a literal secret value that will be written into the project. Prefer the Authentication section, which reads secrets from environment variables.`);
    });
    a.query.forEach((q, i) => { if (!q.key) errors.push(`Query parameter ${i + 1}: the name is empty.`); });
    const bodyErr = validateBody(a.bodyType, a.body);
    if (bodyErr) errors.push(bodyErr);
    if (a.bodyType !== 'none' && !a.body.trim()) errors.push(`Request body type is ${a.bodyType.toUpperCase()} but the body is empty (choose "None" for no body).`);
    if (a.method === 'GET' && a.bodyType !== 'none' && a.body.trim()) warnings.push('A GET request with a body is unusual and many servers ignore it.');
    const envOk = (v) => /^[A-Za-z_][A-Za-z0-9_.]*$/.test(v);
    if (a.auth.type === 'bearer' && !envOk(a.auth.tokenEnv)) errors.push('Bearer token: enter the environment variable name that will hold the token (e.g. API_TOKEN).');
    if (a.auth.type === 'basic' && (!envOk(a.auth.usernameEnv) || !envOk(a.auth.passwordEnv))) errors.push('Basic auth: enter the environment variable names for the username and password.');
    if (a.auth.type === 'apikey' && (!/^[A-Za-z0-9-_]+$/.test(a.auth.headerName) || !envOk(a.auth.keyEnv))) errors.push('API key: enter the header name and the environment variable name that will hold the key.');
    if (a.validation.maxResponseMs && !/^\d{1,7}$/.test(a.validation.maxResponseMs)) errors.push('Maximum response time must be a whole number of milliseconds.');
    a.assertions.forEach((x, i) => {
      const n = `JSONPath assertion ${i + 1}`;
      if (!x.path) errors.push(`${n}: the JSONPath is empty (for example data.id or items[0].name).`);
      if (!B.JSONPATH_OPERATORS.some((o) => o.id === x.operator)) errors.push(`${n}: unknown operator.`);
      if (['equals', 'notEquals', 'contains', 'size', 'greaterThan', 'lessThan'].includes(x.operator) && x.expected === '') errors.push(`${n}: the expected value is empty.`);
      if (['size', 'greaterThan', 'lessThan'].includes(x.operator) && x.expected !== '' && Number.isNaN(Number(x.expected))) errors.push(`${n}: the expected value must be a number for "${x.operator}".`);
    });
    if (a.assertions.length && a.validation.contentType && !/json/i.test(a.validation.contentType)) warnings.push('JSONPath assertions need a JSON response, but the expected content type is not JSON.');
    const pp = pathParamsOf(a.endpoint);
    if (pp.length) warnings.push(`The endpoint has path parameter(s) ${pp.map((p) => '{' + p + '}').join(', ')}. Set their values in the generated api-definitions file (pathParams) before running.`);
    return { errors, warnings };
  }

  /* ======================= naming helpers ======================= */
  function className(name) {
    const base = String(name || '').replace(/[^A-Za-z0-9]+/g, ' ').trim().split(/\s+/).filter(Boolean)
      .map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join('') || 'Api';
    const c = /^[A-Za-z]/.test(base) ? base : 'Api' + base;
    return c.endsWith('Test') ? c : c + 'Test';
  }
  const slug = (name) => String(name || 'api').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'api';
  const camel = (s) => { const c = className(s).replace(/Test$/, ''); return c.charAt(0).toLowerCase() + c.slice(1); };
  const xmlEsc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

  /** Splits endpoints into a common base URL (config.properties) and per-API paths. */
  function splitEndpoints(apis) {
    const parsed = apis.map((a) => {
      const m = /^(https?:\/\/[^/?#]+)([^?#]*)(\?[^#]*)?/i.exec(a.endpoint);
      return { origin: m[1], path: m[2] || '/', query: m[3] ? m[3].slice(1) : '' };
    });
    const counts = {};
    parsed.forEach((p) => { counts[p.origin] = (counts[p.origin] || 0) + 1; });
    const baseUrl = Object.entries(counts).sort((x, y) => y[1] - x[1])[0][0];
    return { baseUrl, parsed };
  }

  /* ======================= static Java sources ======================= */
  const J = {};
  J.ConfigManager = String.raw`package com.qa.api.config;

import java.io.IOException;
import java.io.InputStream;
import java.io.UncheckedIOException;
import java.util.Properties;

/**
 * Central configuration. Lookup order for every key:
 *   1. JVM system property      (mvn test -Dbase.url=https://...)
 *   2. Environment variable     (BASE_URL, or the exact key name)
 *   3. config/config-<env>.properties  (when -Denv=<env> or ENV is set)
 *   4. config/config.properties
 */
public final class ConfigManager {

    private static final Properties PROPERTIES = load();

    private ConfigManager() {
    }

    private static Properties load() {
        Properties props = new Properties();
        read(props, "config/config.properties", true);
        String env = lookup(props, "env");
        if (env != null && !env.isBlank()) {
            read(props, "config/config-" + env.trim() + ".properties", false);
        }
        return props;
    }

    private static void read(Properties props, String resource, boolean required) {
        try (InputStream in = ConfigManager.class.getClassLoader().getResourceAsStream(resource)) {
            if (in == null) {
                if (required) {
                    throw new IllegalStateException(resource + " was not found on the classpath (expected under src/test/resources).");
                }
                return;
            }
            props.load(in);
        } catch (IOException e) {
            throw new UncheckedIOException("Could not read " + resource, e);
        }
    }

    private static String lookup(Properties props, String key) {
        String value = System.getProperty(key);
        if (value == null || value.isBlank()) {
            value = System.getenv(key);
        }
        if (value == null || value.isBlank()) {
            value = System.getenv(key.toUpperCase().replace('.', '_').replace('-', '_'));
        }
        if (value == null || value.isBlank()) {
            value = props.getProperty(key);
        }
        return value == null ? null : value.trim();
    }

    /** Returns the value, or null when the key is not configured anywhere. */
    public static String get(String key) {
        return lookup(PROPERTIES, key);
    }

    /** Returns the value or fails with a message that explains where to configure it. */
    public static String require(String key) {
        String value = get(key);
        if (value == null || value.isBlank()) {
            throw new IllegalStateException("Missing configuration '" + key + "'. Set it in src/test/resources/config/config.properties, "
                    + "as an environment variable (" + key.toUpperCase().replace('.', '_') + ") or with -D" + key + "=...");
        }
        return value;
    }

    public static int getInt(String key, int defaultValue) {
        String value = get(key);
        if (value == null || value.isBlank()) {
            return defaultValue;
        }
        try {
            return Integer.parseInt(value);
        } catch (NumberFormatException e) {
            throw new IllegalStateException("Configuration '" + key + "' must be a whole number but was '" + value + "'.", e);
        }
    }

    public static boolean getBoolean(String key, boolean defaultValue) {
        String value = get(key);
        return value == null || value.isBlank() ? defaultValue : Boolean.parseBoolean(value);
    }
}
`;

  J.ApiConstants = String.raw`package com.qa.api.constants;

/** Shared constants. Keep folder names and defaults here instead of in tests. */
public final class ApiConstants {

    public static final String DEFINITIONS_DIR = "api-definitions/";
    public static final String PAYLOADS_DIR = "payloads/";
    public static final int DEFAULT_TIMEOUT_MS = 30000;
    public static final int MAX_LOGGED_BODY_CHARS = 2000;

    private ApiConstants() {
    }
}
`;

  J.ApiDefinition = String.raw`package com.qa.api.model;

import com.fasterxml.jackson.annotation.JsonIgnoreProperties;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * One API as configured in src/test/resources/api-definitions/<name>.json.
 * Edit the JSON files to change endpoints, headers, parameters, bodies and assertions;
 * the framework code does not need to change.
 */
@JsonIgnoreProperties(ignoreUnknown = true)
public class ApiDefinition {

    public String name;
    public String method = "GET";
    /** Path relative to base.url (e.g. /v1/users/{id}) or a full URL for another host. */
    public String path = "/";
    public Map<String, String> headers = new LinkedHashMap<>();
    public Map<String, String> queryParams = new LinkedHashMap<>();
    public Map<String, String> pathParams = new LinkedHashMap<>();
    public Auth auth = new Auth();
    /** Payload file under src/test/resources/payloads, or null for no body. */
    public String bodyFile;
    public String contentType;
    public int expectedStatus = 200;
    public Validation validation = new Validation();
    public List<JsonPathAssertion> assertions = new ArrayList<>();

    @JsonIgnoreProperties(ignoreUnknown = true)
    public static class Auth {
        /** none | bearer | basic | apikey */
        public String type = "none";
        public String tokenEnv;
        public String usernameEnv;
        public String passwordEnv;
        public String headerName;
        public String keyEnv;
    }

    @JsonIgnoreProperties(ignoreUnknown = true)
    public static class Validation {
        /** Expected text inside the Content-Type header, e.g. application/json. */
        public String contentType;
        public Long maxResponseTimeMs;
        public List<String> bodyContains = new ArrayList<>();
    }

    @JsonIgnoreProperties(ignoreUnknown = true)
    public static class JsonPathAssertion {
        /** Rest Assured (GPath) JSON path, e.g. data.id or items[0].name */
        public String path;
        /** equals | notEquals | contains | notNull | isNull | size | greaterThan | lessThan */
        public String operator = "equals";
        public String expected;
    }
}
`;

  J.DefinitionLoader = String.raw`package com.qa.api.utils;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.qa.api.constants.ApiConstants;
import com.qa.api.model.ApiDefinition;

import java.io.IOException;
import java.io.InputStream;

/** Loads API definitions from src/test/resources/api-definitions. */
public final class DefinitionLoader {

    private static final ObjectMapper MAPPER = new ObjectMapper();

    private DefinitionLoader() {
    }

    public static ApiDefinition load(String fileName) {
        String resource = ApiConstants.DEFINITIONS_DIR + fileName;
        try (InputStream in = DefinitionLoader.class.getClassLoader().getResourceAsStream(resource)) {
            if (in == null) {
                throw new IllegalStateException("API definition not found: src/test/resources/" + resource);
            }
            ApiDefinition definition = MAPPER.readValue(in, ApiDefinition.class);
            if (definition.path == null || definition.path.isBlank()) {
                throw new IllegalStateException("API definition " + resource + " has no 'path'.");
            }
            return definition;
        } catch (IOException e) {
            throw new IllegalStateException("API definition " + resource + " is not valid JSON: " + e.getMessage(), e);
        }
    }
}
`;

  J.PayloadLoader = String.raw`package com.qa.api.utils;

import com.qa.api.constants.ApiConstants;

import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;

/** Reads request bodies (JSON or XML) from src/test/resources/payloads. */
public final class PayloadLoader {

    private PayloadLoader() {
    }

    public static String load(String fileName) {
        String resource = fileName.startsWith(ApiConstants.PAYLOADS_DIR) ? fileName : ApiConstants.PAYLOADS_DIR + fileName;
        try (InputStream in = PayloadLoader.class.getClassLoader().getResourceAsStream(resource)) {
            if (in == null) {
                throw new IllegalStateException("Request body file not found: src/test/resources/" + resource);
            }
            return new String(in.readAllBytes(), StandardCharsets.UTF_8);
        } catch (IOException e) {
            throw new IllegalStateException("Could not read request body " + resource + ": " + e.getMessage(), e);
        }
    }
}
`;

  J.AuthProvider = String.raw`package com.qa.api.auth;

import com.qa.api.config.ConfigManager;
import com.qa.api.model.ApiDefinition;
import io.restassured.RestAssured;
import io.restassured.builder.RequestSpecBuilder;

/**
 * Applies authentication from the API definition. Secrets are NEVER stored in the project:
 * they are read at run time from environment variables or -D system properties.
 */
public final class AuthProvider {

    private AuthProvider() {
    }

    public static void apply(RequestSpecBuilder builder, ApiDefinition.Auth auth) {
        if (auth == null || auth.type == null || "none".equalsIgnoreCase(auth.type)) {
            return;
        }
        switch (auth.type.toLowerCase()) {
            case "bearer":
                builder.addHeader("Authorization", "Bearer " + secret(auth.tokenEnv, "Bearer token"));
                break;
            case "basic":
                builder.setAuth(RestAssured.preemptive().basic(secret(auth.usernameEnv, "Basic auth username"),
                        secret(auth.passwordEnv, "Basic auth password")));
                break;
            case "apikey":
                builder.addHeader(auth.headerName, secret(auth.keyEnv, "API key"));
                break;
            default:
                throw new IllegalStateException("Unknown authentication type '" + auth.type + "'. Use none, bearer, basic or apikey.");
        }
    }

    private static String secret(String variable, String what) {
        String value = variable == null ? null : ConfigManager.get(variable);
        if (value == null || value.isBlank()) {
            throw new IllegalStateException(what + " is not set. Provide it as the environment variable " + variable
                    + " or run with -D" + variable + "=<value>. It is intentionally not stored in the project.");
        }
        return value;
    }
}
`;

  J.ApiLoggingFilter = String.raw`package com.qa.api.logging;

import com.qa.api.constants.ApiConstants;
import io.restassured.filter.Filter;
import io.restassured.filter.FilterContext;
import io.restassured.response.Response;
import io.restassured.specification.FilterableRequestSpecification;
import io.restassured.specification.FilterableResponseSpecification;
import org.apache.logging.log4j.LogManager;
import org.apache.logging.log4j.Logger;

/**
 * Logs every request/response to the console and logs/api-tests.log.
 * Header values are not logged, so tokens and API keys never reach the logs.
 */
public class ApiLoggingFilter implements Filter {

    private static final Logger LOG = LogManager.getLogger(ApiLoggingFilter.class);

    @Override
    public Response filter(FilterableRequestSpecification request, FilterableResponseSpecification responseSpec, FilterContext context) {
        LOG.info("--> {} {}", request.getMethod(), request.getURI());
        Object body = request.getBody();
        if (body != null) {
            LOG.debug("Request body: {}", truncate(String.valueOf(body)));
        }
        long start = System.currentTimeMillis();
        Response response = context.next(request, responseSpec);
        LOG.info("<-- {} {} ({} ms)", response.getStatusCode(), request.getURI(), System.currentTimeMillis() - start);
        LOG.debug("Response body: {}", truncate(response.getBody().asString()));
        return response;
    }

    private static String truncate(String text) {
        if (text == null) {
            return "";
        }
        return text.length() <= ApiConstants.MAX_LOGGED_BODY_CHARS ? text : text.substring(0, ApiConstants.MAX_LOGGED_BODY_CHARS) + "...(truncated)";
    }
}
`;

  J.RequestSpecFactory = String.raw`package com.qa.api.specs;

import com.qa.api.auth.AuthProvider;
import com.qa.api.config.ConfigManager;
import com.qa.api.logging.ApiLoggingFilter;
import com.qa.api.model.ApiDefinition;
import io.restassured.builder.RequestSpecBuilder;
import io.restassured.specification.RequestSpecification;

/** Builds the reusable request specification for one API definition. */
public final class RequestSpecFactory {

    private RequestSpecFactory() {
    }

    public static RequestSpecification build(ApiDefinition definition) {
        RequestSpecBuilder builder = new RequestSpecBuilder()
                .setBaseUri(ConfigManager.require("base.url"))
                .addFilter(new ApiLoggingFilter());
        if (definition.headers != null && !definition.headers.isEmpty()) {
            builder.addHeaders(definition.headers);
        }
        if (definition.queryParams != null && !definition.queryParams.isEmpty()) {
            builder.addQueryParams(definition.queryParams);
        }
        if (definition.contentType != null && !definition.contentType.isBlank()) {
            builder.setContentType(definition.contentType);
        }
        AuthProvider.apply(builder, definition.auth);
        return builder.build();
    }
}
`;

  J.ResponseSpecFactory = String.raw`package com.qa.api.specs;

import com.qa.api.model.ApiDefinition;
import io.restassured.builder.ResponseSpecBuilder;
import io.restassured.specification.ResponseSpecification;

import java.util.concurrent.TimeUnit;

import static org.hamcrest.Matchers.containsString;
import static org.hamcrest.Matchers.lessThanOrEqualTo;

/** Builds the response specification: status code, content type, response time and body text. */
public final class ResponseSpecFactory {

    private ResponseSpecFactory() {
    }

    public static ResponseSpecification build(ApiDefinition definition) {
        ResponseSpecBuilder builder = new ResponseSpecBuilder().expectStatusCode(definition.expectedStatus);
        ApiDefinition.Validation validation = definition.validation;
        if (validation != null) {
            if (validation.contentType != null && !validation.contentType.isBlank()) {
                builder.expectHeader("Content-Type", containsString(validation.contentType));
            }
            if (validation.maxResponseTimeMs != null && validation.maxResponseTimeMs > 0) {
                builder.expectResponseTime(lessThanOrEqualTo(validation.maxResponseTimeMs), TimeUnit.MILLISECONDS);
            }
            if (validation.bodyContains != null) {
                for (String text : validation.bodyContains) {
                    if (text != null && !text.isBlank()) {
                        builder.expectBody(containsString(text));
                    }
                }
            }
        }
        return builder.build();
    }
}
`;

  J.ApiClient = String.raw`package com.qa.api.client;

import com.qa.api.model.ApiDefinition;
import com.qa.api.specs.RequestSpecFactory;
import com.qa.api.utils.PayloadLoader;
import io.restassured.RestAssured;
import io.restassured.http.Method;
import io.restassured.response.Response;
import io.restassured.specification.RequestSpecification;

import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/** Sends one configured API request and returns the response. */
public final class ApiClient {

    private static final Pattern PATH_PARAM = Pattern.compile("\\{([A-Za-z_][\\w-]*)}");

    private ApiClient() {
    }

    public static Response send(ApiDefinition definition) {
        Method method;
        try {
            method = Method.valueOf(definition.method.trim().toUpperCase());
        } catch (IllegalArgumentException e) {
            throw new IllegalStateException("Unsupported HTTP method '" + definition.method + "' in API " + definition.name, e);
        }
        checkPathParams(definition);
        RequestSpecification request = RestAssured.given().spec(RequestSpecFactory.build(definition));
        if (definition.pathParams != null && !definition.pathParams.isEmpty()) {
            request.pathParams(definition.pathParams);
        }
        if (definition.bodyFile != null && !definition.bodyFile.isBlank()) {
            request.body(PayloadLoader.load(definition.bodyFile));
        }
        return request.when().request(method, definition.path).then().extract().response();
    }

    private static void checkPathParams(ApiDefinition definition) {
        Matcher matcher = PATH_PARAM.matcher(definition.path);
        while (matcher.find()) {
            String name = matcher.group(1);
            Map<String, String> values = definition.pathParams;
            if (values == null || values.get(name) == null || values.get(name).isBlank()) {
                throw new IllegalStateException("Path parameter {" + name + "} of API '" + definition.name
                        + "' has no value. Set it in pathParams of its api-definitions file.");
            }
        }
    }
}
`;

  J.JsonPathAssertions = String.raw`package com.qa.api.assertions;

import com.qa.api.model.ApiDefinition;
import io.restassured.response.Response;

import java.math.BigDecimal;
import java.util.ArrayList;
import java.util.Collection;
import java.util.List;
import java.util.Map;

/** Evaluates the configured JSONPath assertions and reports every failure with a clear message. */
public final class JsonPathAssertions {

    private JsonPathAssertions() {
    }

    public static void verify(Response response, List<ApiDefinition.JsonPathAssertion> assertions) {
        if (assertions == null || assertions.isEmpty()) {
            return;
        }
        List<String> failures = new ArrayList<>();
        for (ApiDefinition.JsonPathAssertion assertion : assertions) {
            Object actual;
            try {
                actual = response.jsonPath().get(assertion.path);
            } catch (RuntimeException e) {
                failures.add("JSONPath '" + assertion.path + "' could not be evaluated (is the response JSON?): " + e.getMessage());
                continue;
            }
            String problem = check(assertion, actual);
            if (problem != null) {
                failures.add(problem);
            }
        }
        if (!failures.isEmpty()) {
            throw new AssertionError(failures.size() + " JSONPath assertion(s) failed:\n - " + String.join("\n - ", failures));
        }
    }

    private static String check(ApiDefinition.JsonPathAssertion a, Object actual) {
        String op = a.operator == null ? "equals" : a.operator;
        String expected = a.expected == null ? "" : a.expected;
        String where = "JSONPath '" + a.path + "'";
        switch (op) {
            case "equals":
                return same(actual, expected) ? null : where + " expected to equal '" + expected + "' but was '" + actual + "'";
            case "notEquals":
                return !same(actual, expected) ? null : where + " expected NOT to equal '" + expected + "'";
            case "contains":
                if (actual instanceof Collection) {
                    for (Object item : (Collection<?>) actual) {
                        if (same(item, expected)) {
                            return null;
                        }
                    }
                    return where + " expected to contain '" + expected + "' but was " + actual;
                }
                return actual != null && String.valueOf(actual).contains(expected) ? null
                        : where + " expected to contain '" + expected + "' but was '" + actual + "'";
            case "notNull":
                return actual != null ? null : where + " expected a value but was null/missing";
            case "isNull":
                return actual == null ? null : where + " expected null but was '" + actual + "'";
            case "size":
                Integer size = sizeOf(actual);
                return size != null && size == Integer.parseInt(expected.trim()) ? null
                        : where + " expected size " + expected + " but was " + (size == null ? "not a list/object (" + actual + ")" : size);
            case "greaterThan":
                return compare(actual, expected) > 0 ? null : where + " expected to be greater than " + expected + " but was '" + actual + "'";
            case "lessThan":
                return compare(actual, expected) < 0 ? null : where + " expected to be less than " + expected + " but was '" + actual + "'";
            default:
                return where + " uses unknown operator '" + op + "'";
        }
    }

    private static boolean same(Object actual, String expected) {
        if (actual == null) {
            return "null".equals(expected);
        }
        if (actual instanceof Number) {
            try {
                return new BigDecimal(actual.toString()).compareTo(new BigDecimal(expected.trim())) == 0;
            } catch (NumberFormatException e) {
                return false;
            }
        }
        return String.valueOf(actual).equals(expected);
    }

    private static Integer sizeOf(Object actual) {
        if (actual instanceof Collection) {
            return ((Collection<?>) actual).size();
        }
        if (actual instanceof Map) {
            return ((Map<?, ?>) actual).size();
        }
        if (actual instanceof String) {
            return ((String) actual).length();
        }
        return null;
    }

    private static int compare(Object actual, String expected) {
        if (actual == null) {
            return Integer.MIN_VALUE;
        }
        try {
            return new BigDecimal(actual.toString()).compareTo(new BigDecimal(expected.trim()));
        } catch (NumberFormatException e) {
            return Integer.MIN_VALUE;
        }
    }
}
`;

  J.BaseApiTest = String.raw`package com.qa.api.base;

import com.qa.api.assertions.JsonPathAssertions;
import com.qa.api.client.ApiClient;
import com.qa.api.config.ConfigManager;
import com.qa.api.constants.ApiConstants;
import com.qa.api.model.ApiDefinition;
import com.qa.api.specs.ResponseSpecFactory;
import com.qa.api.utils.DefinitionLoader;
import io.restassured.RestAssured;
import io.restassured.config.HttpClientConfig;
import io.restassured.config.RestAssuredConfig;
import io.restassured.response.Response;
import org.apache.logging.log4j.LogManager;
import org.apache.logging.log4j.Logger;
import org.testng.annotations.BeforeSuite;

/** Base class for all API tests: global Rest Assured configuration and the common test steps. */
public abstract class BaseApiTest {

    protected final Logger log = LogManager.getLogger(getClass());

    @BeforeSuite(alwaysRun = true)
    public void configureRestAssured() {
        int timeout = ConfigManager.getInt("request.timeout.ms", ApiConstants.DEFAULT_TIMEOUT_MS);
        RestAssured.config = RestAssuredConfig.config().httpClient(HttpClientConfig.httpClientConfig()
                .setParam("http.connection.timeout", timeout)
                .setParam("http.socket.timeout", timeout));
        if (ConfigManager.getBoolean("relaxed.https", false)) {
            RestAssured.useRelaxedHTTPSValidation();
        }
        LogManager.getLogger(BaseApiTest.class).info("Running API tests against {}", ConfigManager.require("base.url"));
    }

    protected ApiDefinition definition(String fileName) {
        return DefinitionLoader.load(fileName);
    }

    /** Sends the request, then checks status, content type, response time, body text and JSONPath assertions. */
    protected Response executeAndVerify(ApiDefinition definition) {
        Response response = ApiClient.send(definition);
        response.then().spec(ResponseSpecFactory.build(definition));
        JsonPathAssertions.verify(response, definition.assertions);
        return response;
    }
}
`;

  J.TestListener = String.raw`package com.qa.api.listeners;

import org.apache.logging.log4j.LogManager;
import org.apache.logging.log4j.Logger;
import org.testng.ITestListener;
import org.testng.ITestResult;

/** Writes test start / pass / fail / skip events to the log. */
public class TestListener implements ITestListener {

    private static final Logger LOG = LogManager.getLogger(TestListener.class);

    @Override
    public void onTestStart(ITestResult result) {
        LOG.info("START  {}", name(result));
    }

    @Override
    public void onTestSuccess(ITestResult result) {
        LOG.info("PASS   {} ({} ms)", name(result), result.getEndMillis() - result.getStartMillis());
    }

    @Override
    public void onTestFailure(ITestResult result) {
        LOG.error("FAIL   {}: {}", name(result), result.getThrowable() == null ? "" : result.getThrowable().getMessage());
    }

    @Override
    public void onTestSkipped(ITestResult result) {
        LOG.warn("SKIP   {}", name(result));
    }

    private static String name(ITestResult result) {
        return result.getTestClass().getRealClass().getSimpleName() + "." + result.getMethod().getMethodName();
    }
}
`;

  /* ======================= generated (dynamic) files ======================= */
  function pom(artifactId) {
    return `<?xml version="1.0" encoding="UTF-8"?>
<project xmlns="http://maven.apache.org/POM/4.0.0"
         xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"
         xsi:schemaLocation="http://maven.apache.org/POM/4.0.0 http://maven.apache.org/xsd/maven-4.0.0.xsd">
    <modelVersion>4.0.0</modelVersion>

    <groupId>com.qa</groupId>
    <artifactId>${artifactId}</artifactId>
    <version>1.0.0</version>
    <name>${artifactId}</name>
    <description>Rest Assured API automation generated by QA's Daily Helper</description>

    <properties>
        <maven.compiler.release>11</maven.compiler.release>
        <project.build.sourceEncoding>UTF-8</project.build.sourceEncoding>
        <rest-assured.version>5.5.0</rest-assured.version>
        <testng.version>7.10.2</testng.version>
        <jackson.version>2.17.2</jackson.version>
        <log4j.version>2.23.1</log4j.version>
    </properties>

    <dependencies>
        <dependency>
            <groupId>io.rest-assured</groupId>
            <artifactId>rest-assured</artifactId>
            <version>\${rest-assured.version}</version>
        </dependency>
        <dependency>
            <groupId>com.fasterxml.jackson.core</groupId>
            <artifactId>jackson-databind</artifactId>
            <version>\${jackson.version}</version>
        </dependency>
        <dependency>
            <groupId>org.apache.logging.log4j</groupId>
            <artifactId>log4j-api</artifactId>
            <version>\${log4j.version}</version>
        </dependency>
        <dependency>
            <groupId>org.apache.logging.log4j</groupId>
            <artifactId>log4j-core</artifactId>
            <version>\${log4j.version}</version>
        </dependency>
        <dependency>
            <groupId>org.apache.logging.log4j</groupId>
            <artifactId>log4j-slf4j2-impl</artifactId>
            <version>\${log4j.version}</version>
        </dependency>
        <dependency>
            <groupId>org.testng</groupId>
            <artifactId>testng</artifactId>
            <version>\${testng.version}</version>
            <scope>test</scope>
        </dependency>
    </dependencies>

    <build>
        <plugins>
            <plugin>
                <groupId>org.apache.maven.plugins</groupId>
                <artifactId>maven-compiler-plugin</artifactId>
                <version>3.13.0</version>
            </plugin>
            <plugin>
                <groupId>org.apache.maven.plugins</groupId>
                <artifactId>maven-surefire-plugin</artifactId>
                <version>3.2.5</version>
                <configuration>
                    <suiteXmlFiles>
                        <suiteXmlFile>testng.xml</suiteXmlFile>
                    </suiteXmlFiles>
                </configuration>
            </plugin>
        </plugins>
    </build>
</project>
`;
  }

  const LOG4J2 = `<?xml version="1.0" encoding="UTF-8"?>
<!-- Console + file logging. Change level="info" to "debug" to also log request/response bodies. -->
<Configuration status="WARN">
    <Appenders>
        <Console name="Console" target="SYSTEM_OUT">
            <PatternLayout pattern="%d{HH:mm:ss.SSS} %-5level [%c{1}] %msg%n"/>
        </Console>
        <File name="File" fileName="logs/api-tests.log" append="true">
            <PatternLayout pattern="%d{yyyy-MM-dd HH:mm:ss.SSS} %-5level [%c{1}] %msg%n"/>
        </File>
    </Appenders>
    <Loggers>
        <Root level="info">
            <AppenderRef ref="Console"/>
            <AppenderRef ref="File"/>
        </Root>
    </Loggers>
</Configuration>
`;

  function testClass(api, defFile) {
    const cls = className(api.name);
    const method = camel(api.name) + 'ReturnsExpectedResponse';
    const what = `${api.method} ${api.name} returns HTTP ${api.expectedStatus}` + (api.assertions.length ? ` and passes ${api.assertions.length} JSONPath assertion(s)` : '');
    return `package ${PKG}.tests;

import ${PKG}.base.BaseApiTest;
import ${PKG}.model.ApiDefinition;
import io.restassured.response.Response;
import org.testng.annotations.Test;

/**
 * ${api.name}: ${api.method} ${api.endpoint.replace(/\*\//g, '* /')}
 * Configuration: src/test/resources/${'api-definitions/' + defFile}
 */
public class ${cls} extends BaseApiTest {

    private static final String DEFINITION = "${defFile}";

    @Test(description = "${what.replace(/"/g, '\\"')}")
    public void ${method}() {
        ApiDefinition definition = definition(DEFINITION);
        Response response = executeAndVerify(definition);
        log.info("{} responded with HTTP {} in {} ms", definition.name, response.getStatusCode(), response.getTime());
    }
}
`;
  }

  function testngXml(classes) {
    return `<!DOCTYPE suite SYSTEM "https://testng.org/testng-1.0.dtd">
<suite name="API Test Suite" verbose="1">
    <listeners>
        <listener class-name="${PKG}.listeners.TestListener"/>
    </listeners>
    <test name="API Tests">
        <classes>
${classes.map((c) => `            <class name="${PKG}.tests.${c}"/>`).join('\n')}
        </classes>
    </test>
</suite>
`;
  }

  function definitionJson(api, path, queryFromUrl, bodyFile) {
    const headers = {};
    api.headers.forEach((h) => { if (h.key) headers[h.key] = h.value; });
    const query = {};
    new URLSearchParams(queryFromUrl).forEach((v, k) => { query[k] = v; });
    api.query.forEach((q) => { if (q.key) query[q.key] = q.value; });
    const pathParams = {};
    pathParamsOf(path).forEach((p) => { pathParams[p] = ''; });
    const auth = { type: api.auth.type };
    if (api.auth.type === 'bearer') auth.tokenEnv = api.auth.tokenEnv;
    if (api.auth.type === 'basic') { auth.usernameEnv = api.auth.usernameEnv; auth.passwordEnv = api.auth.passwordEnv; }
    if (api.auth.type === 'apikey') { auth.headerName = api.auth.headerName; auth.keyEnv = api.auth.keyEnv; }
    const hasCt = Object.keys(headers).some((k) => k.toLowerCase() === 'content-type');
    const contentType = bodyFile && !hasCt ? (api.bodyType === 'xml' ? 'application/xml' : 'application/json') : null;
    const validation = {
      contentType: api.validation.contentType || null,
      maxResponseTimeMs: api.validation.maxResponseMs ? Number(api.validation.maxResponseMs) : null,
      bodyContains: api.validation.bodyContains.split('\n').map((s) => s.trim()).filter(Boolean)
    };
    return JSON.stringify({
      name: api.name,
      method: api.method,
      path,
      headers,
      queryParams: query,
      pathParams,
      auth,
      bodyFile: bodyFile || null,
      contentType,
      expectedStatus: Number(api.expectedStatus),
      validation,
      assertions: api.assertions.map((a) => ({ path: a.path, operator: a.operator, expected: a.expected }))
    }, null, 2) + '\n';
  }

  function prettyBody(api) {
    const t = api.body.trim();
    if (api.bodyType === 'json') { try { return JSON.stringify(JSON.parse(t), null, 2) + '\n'; } catch (e) { return t + '\n'; } }
    return t + '\n';
  }

  /* ======================= README ======================= */
  function readme(o) {
    const first = o.items[0];
    const authed = o.items.filter((i) => i.api.auth.type !== 'none');
    const envVars = [...new Set(authed.flatMap((i) => (i.api.auth.type === 'bearer' ? [i.api.auth.tokenEnv]
      : i.api.auth.type === 'basic' ? [i.api.auth.usernameEnv, i.api.auth.passwordEnv]
        : [i.api.auth.keyEnv])))];
    const jsonItem = o.items.find((i) => i.api.bodyType === 'json');
    const xmlItem = o.items.find((i) => i.api.bodyType === 'xml');
    const row = (i) => `| ${i.api.name} | ${i.api.method} | \`${i.path}\` | \`api-definitions/${i.defFile}\` | ${i.bodyFile ? '`payloads/' + i.bodyFile + '`' : '-'} | \`${i.cls}\` |`;
    return `# ${o.projectName}

API automation framework generated by **QA's Daily Helper** on ${o.date} for ${o.items.length} API(s).

## 1. Project overview

**Purpose.** Automated regression checks for the configured REST APIs: each API is called with its configured method, headers, query parameters, authentication and request body, and the response is verified (status code, content type, response time, body text and JSONPath assertions).

**Technology stack.** Java 11+, Maven, Rest Assured 5, TestNG 7, Jackson (JSON), Log4j 2 (logging).

**Framework architecture.**

\`\`\`
TestNG test class (one per API)          src/test/java/com/qa/api/tests
   └─ BaseApiTest.executeAndVerify()     common steps for every API
        ├─ DefinitionLoader              reads api-definitions/<api>.json   (WHAT to call)
        ├─ ApiClient                     sends the request
        │    ├─ RequestSpecFactory       base URL, headers, query params, content type, logging
        │    ├─ AuthProvider             bearer / basic / API key from environment variables
        │    └─ PayloadLoader            request body from payloads/<api>.json|xml
        ├─ ResponseSpecFactory           status code, content type, response time, body text
        └─ JsonPathAssertions            configured JSONPath checks with clear failure messages
\`\`\`

The API details live in **data files**, not in Java code. Changing an endpoint, header, parameter or body never requires changing the framework classes.

Configured APIs:

| API | Method | Path | Definition | Request body | Test class |
|---|---|---|---|---|---|
${o.items.map(row).join('\n')}

Base URL (\`base.url\`): \`${o.baseUrl}\`

## 2. Prerequisites

- **Java JDK 11 or newer**: check with \`java -version\`. Download from https://adoptium.net if needed, and set \`JAVA_HOME\`.
- **Maven 3.8 or newer**: check with \`mvn -v\`. Download from https://maven.apache.org/download.cgi and add \`bin\` to \`PATH\`.
- **IDE (optional)**: IntelliJ IDEA (Community is fine) or Eclipse with TestNG support. Open the folder as a Maven project.
- **Environment configuration**:
  - Internet access to Maven Central for the first build, and network access to the API host.
${envVars.length ? `  - Set these environment variables before running (secrets are never stored in the project): ${envVars.map((v) => '`' + v + '`').join(', ')}.` : '  - No authentication secrets are needed for the configured APIs.'}

## 3. Project structure

\`\`\`
pom.xml                                    dependencies and build (Maven)
testng.xml                                 the test suite: which test classes run, listener
src/main/java/com/qa/api/
  config/ConfigManager.java                reads config.properties, -D properties and environment variables
  constants/ApiConstants.java              folder names and defaults
  model/ApiDefinition.java                 structure of an api-definitions JSON file
  utils/DefinitionLoader.java              loads api-definitions/*.json
  utils/PayloadLoader.java                 loads payloads/*.json|xml
  auth/AuthProvider.java                   applies bearer / basic / API-key authentication
  specs/RequestSpecFactory.java            reusable request specification
  specs/ResponseSpecFactory.java           reusable response specification
  client/ApiClient.java                    sends a configured request
  assertions/JsonPathAssertions.java       JSONPath assertion engine
  logging/ApiLoggingFilter.java            request/response logging (header values are never logged)
src/test/java/com/qa/api/
  base/BaseApiTest.java                    common setup and executeAndVerify()
  listeners/TestListener.java              logs test start / pass / fail
  tests/*Test.java                         one test class per API
src/test/resources/
  config/config.properties                 base URL, timeouts, environment
  api-definitions/*.json                   ONE FILE PER API: endpoint, method, headers, auth, params, validations
  payloads/*.json | *.xml                  request bodies
  log4j2.xml                               logging configuration
logs/                                      created at run time (api-tests.log)
target/surefire-reports/                   created at run time (TestNG reports)
\`\`\`

## 4. API endpoint configuration

**Where to add the API endpoint.**
- The host goes in \`src/test/resources/config/config.properties\` as \`base.url\`. You can override it per run with \`-Dbase.url=https://staging.example.com\` or the \`BASE_URL\` environment variable.
- Each API's path goes in its definition file, \`src/test/resources/api-definitions/<api>.json\`, in \`"path"\`. Use a full URL in \`"path"\` for an API on a different host.

\`\`\`json
{
  "name": "${first.api.name}",
  "method": "${first.api.method}",
  "path": "${first.path}",
  "expectedStatus": ${first.api.expectedStatus}
}
\`\`\`

- **HTTP method**: \`"method"\` is one of \`GET\`, \`POST\`, \`PUT\`, \`PATCH\`, \`DELETE\`.
- **Headers**: \`"headers": { "Accept": "application/json", "X-Correlation-Id": "qa-run" }\`. Do not put tokens here; use \`auth\`.
- **Authentication**: secrets come from environment variables or \`-D\` properties, never from files.

| Type | Definition | Provide at run time |
|---|---|---|
| Bearer token | \`"auth": { "type": "bearer", "tokenEnv": "API_TOKEN" }\` | \`API_TOKEN=<token>\` |
| Basic | \`"auth": { "type": "basic", "usernameEnv": "API_USERNAME", "passwordEnv": "API_PASSWORD" }\` | \`API_USERNAME\`, \`API_PASSWORD\` |
| API key header | \`"auth": { "type": "apikey", "headerName": "x-api-key", "keyEnv": "API_KEY" }\` | \`API_KEY=<key>\` |
| None | \`"auth": { "type": "none" }\` | nothing |

- **Query parameters**: \`"queryParams": { "page": "1", "size": "20" }\`. They are added as \`?page=1&size=20\`.
- **Path parameters**: write placeholders in the path (\`/users/{id}\`) and give the values in \`"pathParams": { "id": "42" }\`. A test fails with a clear message if a value is missing.

## 5. API request body configuration

**JSON body.** Put the payload in \`src/test/resources/payloads/<api>.json\` and reference it from the definition with \`"bodyFile": "<api>.json"\` and \`"contentType": "application/json"\`.
${jsonItem ? `In this project: \`payloads/${jsonItem.bodyFile}\` is used by **${jsonItem.api.name}**.\n` : ''}
\`\`\`json
{ "name": "QA User", "email": "qa.user@example.com" }
\`\`\`

**XML body.** Put the payload in \`src/test/resources/payloads/<api>.xml\` and reference it with \`"bodyFile": "<api>.xml"\` and \`"contentType": "application/xml"\`.
${xmlItem ? `In this project: \`payloads/${xmlItem.bodyFile}\` is used by **${xmlItem.api.name}**.\n` : ''}
\`\`\`xml
<user><name>QA User</name><email>qa.user@example.com</email></user>
\`\`\`

**Updating payloads.** Edit the payload file. No Java change is needed. Keep it valid JSON or XML: an invalid file is sent as-is and the API will usually answer 400.

**Multiple request bodies.**
- Each API has its own payload file.
- To test the same API with another body, add a second definition (for example \`create-user-invalid.json\`) pointing to another payload file, with its own \`expectedStatus\` and assertions.
- Then add a test class for it (see section 9).

**Response validation** (optional, in the definition):

\`\`\`json
"validation": { "contentType": "application/json", "maxResponseTimeMs": 3000, "bodyContains": ["\\"status\\""] },
"assertions": [
  { "path": "data.id", "operator": "notNull", "expected": "" },
  { "path": "data.email", "operator": "equals", "expected": "qa.user@example.com" },
  { "path": "items", "operator": "size", "expected": "20" }
]
\`\`\`

Operators: \`equals\`, \`notEquals\`, \`contains\`, \`notNull\`, \`isNull\`, \`size\`, \`greaterThan\`, \`lessThan\`. Paths use Rest Assured's JsonPath (GPath) syntax: \`data.id\`, \`items[0].name\`, \`items.size()\`.

## 6. API test execution

\`\`\`bash
mvn clean test                                            # run all API tests (testng.xml)
mvn test -Dtest=${first.cls}                              # run one API test class
mvn test -Dbase.url=https://staging.example.com           # another environment
mvn test -Denv=staging                                    # also loads config/config-staging.properties
${envVars.length ? envVars.map((v) => `${v}=<value> `).join('') + 'mvn test        # Linux/macOS with secrets\n' : ''}\`\`\`

Windows PowerShell:

\`\`\`powershell
${envVars.length ? envVars.map((v) => `$env:${v}="<value>"`).join('; ') + '\n' : ''}mvn clean test
\`\`\`

The first run downloads the dependencies from Maven Central.

## 7. Reports and logging

| Output | Location |
|---|---|
| TestNG HTML report | \`target/surefire-reports/index.html\` and \`emailable-report.html\` |
| JUnit-style XML (for CI) | \`target/surefire-reports/TEST-*.xml\` |
| Execution log | \`logs/api-tests.log\` (and the console): every request (method, URL), status and duration, plus test start/pass/fail |

Set \`<Root level="debug">\` in \`src/test/resources/log4j2.xml\` to also log request and response bodies (truncated to 2,000 characters). Header values, and therefore tokens, are never logged.

## 8. Troubleshooting

| Problem | Solution |
|---|---|
| \`Missing configuration 'base.url'\` | Set \`base.url\` in config.properties or pass \`-Dbase.url=...\`. |
| \`Bearer token is not set ... API_TOKEN\` (or Basic / API key) | Set the named environment variable or \`-D\` property before \`mvn test\`. |
| \`Path parameter {id} ... has no value\` | Fill \`pathParams\` in the API's definition file. |
| \`Expected status code <200> but was <401>\` | The credentials are wrong or expired, or the wrong environment is in use. |
| \`... but was <404>\` | Check \`base.url\` plus \`path\` (leading slash, API version). |
| \`... but was <400>/<415>\` | The payload is invalid or the content type is wrong. Validate the payload file and \`contentType\`. |
| \`JSONPath 'x' could not be evaluated\` | The response is not JSON, or the path is wrong. Inspect the logged response body (debug level). |
| \`Connection refused\` / timeout | The host is unreachable (VPN or proxy?). Raise \`request.timeout.ms\` for slow environments. |
| SSL / PKIX certificate errors | For test environments with self-signed certificates only, set \`relaxed.https=true\`. |
| \`API definition not found\` | The \`DEFINITION\` file name in the test class must match the file in \`api-definitions/\`. |
| Maven cannot download dependencies | Check the internet or proxy settings (\`~/.m2/settings.xml\`). |

## 9. Adding new APIs

1. **Create the definition.** Copy an existing file in \`src/test/resources/api-definitions/\` (for example \`${first.defFile}\`) to \`my-new-api.json\`. Set \`name\`, \`method\`, \`path\`, \`headers\`, \`queryParams\`, \`pathParams\`, \`auth\`, \`expectedStatus\`, \`validation\` and \`assertions\`.
2. **Add the request body (optional).** Create \`src/test/resources/payloads/my-new-api.json\` (or \`.xml\`), and set \`"bodyFile"\` and \`"contentType"\`.
3. **Create the test class.** Copy \`src/test/java/com/qa/api/tests/${first.cls}.java\` to \`MyNewApiTest.java\`. Rename the class and set \`DEFINITION = "my-new-api.json"\`.
4. **Register the class.** Add it to \`testng.xml\`: \`<class name="com.qa.api.tests.MyNewApiTest"/>\`.
5. **Run it.** \`mvn test -Dtest=MyNewApiTest\`.

You do not need to change the framework classes (\`ApiClient\`, specs, \`AuthProvider\`, assertions) to add an endpoint. They are driven entirely by the definition file.
`;
  }

  /* ======================= project builder ======================= */
  function buildProject(apisIn, opts) {
    const o = Object.assign({ projectName: 'restassured-api-automation' }, opts || {});
    const apis = apisIn.map(normalizeApi);
    if (!apis.length) throw new B.AppError('RA_NO_API', 'Select at least one API configuration to generate the Rest Assured project.');
    const problems = [];
    apis.forEach((a) => {
      const v = validateApi(a, apis);
      if (v.errors.length) problems.push(`${a.name || '(unnamed API)'}: ${v.errors.join(' ')}`);
    });
    if (problems.length) throw new B.AppError('RA_INVALID', 'Fix the API configuration first:\n' + problems.join('\n'), null, 'Edit the API(s) listed above, Save, then Generate again.');

    const { baseUrl, parsed } = splitEndpoints(apis);
    const usedDef = new Set();
    const items = apis.map((api, i) => {
      const p = parsed[i];
      let base = slug(api.name);
      while (usedDef.has(base)) base += '-x';
      usedDef.add(base);
      const path = p.origin === baseUrl ? p.path : p.origin + p.path;
      const bodyFile = api.bodyType !== 'none' && api.body.trim() ? base + (api.bodyType === 'xml' ? '.xml' : '.json') : null;
      return { api, path, query: p.query, defFile: base + '.json', bodyFile, cls: className(api.name) };
    });

    const R = 'src/test/resources/';
    const files = [
      { path: 'pom.xml', content: pom(o.projectName) },
      { path: 'testng.xml', content: testngXml(items.map((x) => x.cls)) },
      { path: '.gitignore', content: 'target/\nlogs/\n.idea/\n*.iml\n.vscode/\n' },
      { path: R + 'config/config.properties', content: [
        '# Base URL of the API under test. Override per run: -Dbase.url=... or the BASE_URL environment variable.',
        'base.url=' + baseUrl,
        '# Optional: -Denv=staging also loads config/config-staging.properties (values there win).',
        'env=',
        '# Connection and read timeout in milliseconds.',
        'request.timeout.ms=30000',
        '# true only for test environments with self-signed certificates.',
        'relaxed.https=false',
        ''
      ].join('\n') },
      { path: R + 'log4j2.xml', content: LOG4J2 }
    ];
    const main = 'src/main/java/' + PKG_PATH + '/';
    const test = 'src/test/java/' + PKG_PATH + '/';
    files.push(
      { path: main + 'config/ConfigManager.java', content: J.ConfigManager },
      { path: main + 'constants/ApiConstants.java', content: J.ApiConstants },
      { path: main + 'model/ApiDefinition.java', content: J.ApiDefinition },
      { path: main + 'utils/DefinitionLoader.java', content: J.DefinitionLoader },
      { path: main + 'utils/PayloadLoader.java', content: J.PayloadLoader },
      { path: main + 'auth/AuthProvider.java', content: J.AuthProvider },
      { path: main + 'logging/ApiLoggingFilter.java', content: J.ApiLoggingFilter },
      { path: main + 'specs/RequestSpecFactory.java', content: J.RequestSpecFactory },
      { path: main + 'specs/ResponseSpecFactory.java', content: J.ResponseSpecFactory },
      { path: main + 'client/ApiClient.java', content: J.ApiClient },
      { path: main + 'assertions/JsonPathAssertions.java', content: J.JsonPathAssertions },
      { path: test + 'base/BaseApiTest.java', content: J.BaseApiTest },
      { path: test + 'listeners/TestListener.java', content: J.TestListener }
    );
    items.forEach((x) => {
      files.push({ path: R + 'api-definitions/' + x.defFile, content: definitionJson(x.api, x.path, x.query, x.bodyFile) });
      if (x.bodyFile) files.push({ path: R + 'payloads/' + x.bodyFile, content: prettyBody(x.api) });
      files.push({ path: test + 'tests/' + x.cls + '.java', content: testClass(x.api, x.defFile) });
    });
    files.push({ path: 'README.md', content: readme({ projectName: o.projectName, date: new Date().toISOString().slice(0, 10), items, baseUrl }) });
    return { files, testCount: items.length, baseUrl };
  }

  B.restAssured = { normalizeApi, validateApi, validateBody, buildProject, className, pathParamsOf };
})();
