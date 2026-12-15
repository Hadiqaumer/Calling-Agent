const express = require("express");
const XLSX = require("xlsx");
const { query, getClient } = require("../db/postgres");
const { authenticate, requireRole, requirePermission } = require("../middleware/auth");

const router = express.Router();
const offerManagers = ["super_admin", "manager", "team_leader", "hr"];
const canManageOffers = requirePermission("manage_offers");
const canDeleteOffers = requirePermission("delete_offers");
// Search agents can browse the catalog (feeds, locations, packages, discounts)
// read-only. Every write route below still requires canManageOffers.
const canViewOffers = requireRole(...offerManagers, "agent");
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const importBatchSize = 500;
const categoryLocationsPageSize = 20;
const binaryUpload = express.raw({
  type: [
    "application/octet-stream",
    "text/csv",
    "application/vnd.ms-excel",
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
  ],
  limit: "10mb"
});

router.use(authenticate);

function normalizedLocationPart(value) {
  return String(value || "").trim().toLowerCase();
}

function makeLocationKey(building, zoneName, category) {
  return JSON.stringify([
    normalizedLocationPart(building),
    normalizedLocationPart(zoneName),
    normalizedLocationPart(category)
  ]);
}

const locationSearchStopWords = new Set([
  "the", "a", "an", "and", "or", "of", "in", "at", "on", "near", "to",
  "building", "bldg", "tower", "residence", "residential", "community"
]);

function normalizeLocationText(value) {
  return String(value || "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()
    .toLowerCase();
}

function locationTokens(value) {
  return normalizeLocationText(value)
    .split(" ")
    .filter(token => token.length > 1 && !locationSearchStopWords.has(token));
}

function locationMatchScore(query, candidate) {
  const normalizedQuery = normalizeLocationText(query);
  const normalizedCandidate = normalizeLocationText(candidate);
  if (!normalizedQuery || !normalizedCandidate) return 0;
  if (normalizedQuery === normalizedCandidate) return 100;
  if (normalizedCandidate.includes(normalizedQuery) || normalizedQuery.includes(normalizedCandidate)) return 85;

  const queryTokens = locationTokens(query);
  const candidateTokens = locationTokens(candidate);
  if (!queryTokens.length || !candidateTokens.length) return 0;
  const candidateSet = new Set(candidateTokens);
  const matched = queryTokens.filter(token => candidateSet.has(token));
  if (!matched.length) return 0;
  return Math.round((matched.length / Math.max(queryTokens.length, candidateTokens.length)) * 70);
}

function bestLocationMatch(query, location) {
  const queryWords = locationTokens(query);
  const candidateWords = new Set([
    ...locationTokens(location.building), ...locationTokens(location.zone_name),
    ...locationTokens(location.ga_id), ...locationTokens(location.package)
  ]);
  const matchedWords = queryWords.filter(word => candidateWords.has(word)).length;
  const wordScore = matchedWords ? Math.min(80, 35 + matchedWords * 12) : 0;
  return Math.max(
    wordScore,
    locationMatchScore(query, location.building),
    locationMatchScore(query, location.zone_name),
    locationMatchScore(query, location.ga_id),
    locationMatchScore(query, location.package),
    locationMatchScore(query, `${location.building || ""} ${location.zone_name || ""}`),
    locationMatchScore(query, `${location.zone_name || ""} ${location.building || ""}`)
  );
}

function parseDate(value, rowNumber, fieldName) {
  if (value === undefined || value === null || value === "") return null;
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    return value.toISOString().slice(0, 10);
  }
  if (typeof value === "number") {
    const parsed = XLSX.SSF.parse_date_code(value);
    if (parsed) {
      return `${String(parsed.y).padStart(4, "0")}-${String(parsed.m).padStart(2, "0")}-${String(parsed.d).padStart(2, "0")}`;
    }
  }
  const text = String(value).trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) {
    const parsed = new Date(`${text}T00:00:00Z`);
    if (!Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === text) return text;
  }
  throw new Error(`Row ${rowNumber}: ${fieldName} must use YYYY-MM-DD format`);
}

function dateOnlyString(value) {
  if (!value) return null;
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    const year = value.getFullYear();
    const month = String(value.getMonth() + 1).padStart(2, "0");
    const day = String(value.getDate()).padStart(2, "0");
    return `${year}-${month}-${day}`;
  }
  return String(value).slice(0, 10);
}

function parsePrice(value, rowNumber) {
  if (value === undefined || value === null || String(value).trim() === "") return null;
  const price = Number(value);
  if (!Number.isFinite(price) || price < 0 || price > 99999999.99) {
    throw new Error(`Row ${rowNumber}: price must be between 0 and 99999999.99`);
  }
  return price;
}

function normalizeHeader(value) {
  return String(value || "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
}

const importHeaderAliases = {
  building: ["building", "building_name", "tower", "tower_name", "towers_community", "community", "property", "property_name", "development", "location", "location_name", "site_name", "address"],
  zone_name: ["zone_name", "zone", "district", "city"],
  area_name: ["area_name", "area", "community"],
  location_category: ["location_category", "location_package", "category", "network", "coverage_type", "location_type", "provider"],
  ga_id: ["ga_id", "gaid", "gid", "gid_info", "eid", "global_area_id"],
  location_id: ["location_id", "location_uuid", "record_id"],
  area_type: ["area_type", "property_type", "building_type"],
  retail_4_regions: ["retail_4_regions", "region", "region_name"],
  retail_16_areas: ["retail_16_areas", "retail_area", "retail_16_area"],
  emirate: ["emirate", "emirate_name"],
  zone_id: ["zone_id", "zoneid"],
  taawun_project_code: ["taawun_project_code", "project_code"],
  taawun_project_name: ["taawun_project_name", "project_name"],
  zone_type: ["zone_type"],
  sub_zone: ["sub_zone", "subzone"],
  pis_area: ["pis_area"],
  latitude: ["latitude", "lat"],
  longitude: ["longitude", "lon", "lng", "long"],
  residential_units: ["residential_units", "units", "unit_count"],
  package_name: ["package_name", "package", "offer_name", "offer", "plan_name", "plan", "product_name", "service_plan", "product", "name"],
  package_code: ["package_code", "package_id", "offer_code", "plan_code", "product_code", "sku"],
  zone_categories: ["zone_categories", "location_categories", "zone_types", "area_types"],
  company_names: ["company_names", "companies", "company", "company_name"],
  internet_type: ["internet_type", "internet", "connection_type"],
  building_mode: ["building_mode"],
  description: ["description", "package_description", "offer_description", "details"],
  price: ["price", "monthly_price", "monthly_fee", "amount", "fee"],
  discount_code: ["discount_code", "promo_code", "promotion_code"],
  discount_name: ["discount_name", "promo_name", "promotion_name"],
  discount_details: ["discount_details", "discount_description", "discount_text", "discount", "promotion", "promotion_details", "promo_details"],
  discount_value: ["discount_value", "discount_percent", "discount_percentage", "discount_amount", "percent_off", "percentage_off"],
  discount_type: ["discount_type", "promotion_type"],
  valid_from: ["valid_from", "start_date", "effective_from"],
  valid_to: ["valid_to", "end_date", "expiry_date", "expires_on"],
  active: ["active", "status", "offer_status"]
};

const importHeaderToField = new Map(
  Object.entries(importHeaderAliases).flatMap(([field, aliases]) =>
    aliases.map(alias => [normalizeHeader(alias), field])
  )
);

function inferLocationCategory(sheetName) {
  const name = normalizeHeader(sheetName);
  if (name.includes("inzone")) return "INZONE";
  if (name.includes("fne")) return "FNE";
  if (name.includes("tawn") || name.includes("town")) return "TAWN";
  if (name.includes("etisalat")) return "ETISALAT";
  return "";
}

function inferRowLocationCategory(fields, sheetName) {
  const explicit = String(fields.location_category || "").trim();
  if (explicit) return explicit.toUpperCase();

  const areaType = normalizeHeader(fields.area_type);
  if (areaType.includes("fne")) return "FNE";
  if (areaType.includes("taawun") || areaType.includes("town")) return "TAWN";
  if (areaType === "pis") return "PIS";
  if (areaType.includes("inzone")) return "INZONE";
  if (normalizeHeader(fields.zone_type).includes("shared")) return "SHARED";
  return inferLocationCategory(sheetName);
}

function parseLocationRow(fields, rowNumber) {
  const building = String(fields.building || "").trim();
  if (!building) throw new Error(`Row ${rowNumber}: building is required`);
  const combinedType = String(fields.location_category || fields.zone_type || fields.area_type || inferRowLocationCategory(fields, fields.sheet_name || "") || "").trim();

  const location = {
    building,
    zoneName: String(fields.zone_name || "").trim(),
    category: combinedType,
    gaId: String(fields.ga_id || "").trim(),
    areaType: combinedType,
    retail4Regions: String(fields.retail_4_regions || "").trim(),
    retail16Areas: String(fields.retail_16_areas || "").trim(),
    emirate: String(fields.emirate || "").trim(),
    zoneId: String(fields.zone_id || "").trim(),
    taawunProjectCode: String(fields.taawun_project_code || "").trim(),
    taawunProjectName: String(fields.taawun_project_name || "").trim(),
    zoneType: combinedType,
    subZone: String(fields.sub_zone || "").trim(),
    pisArea: String(fields.pis_area || "").trim(),
    residentialUnits: String(fields.residential_units || "").trim(),
    latitude: null,
    longitude: null
  };
  for (const [field, value, maxLength] of [
    ["building", location.building, 255],
    ["zone_name", location.zoneName, 255],
    ["location_category", location.category, 50],
    ["ga_id", location.gaId, 100],
    ["area_type", location.areaType, 100],
    ["retail_4_regions", location.retail4Regions, 255],
    ["retail_16_areas", location.retail16Areas, 255],
    ["emirate", location.emirate, 100],
    ["zone_id", location.zoneId, 50],
    ["taawun_project_code", location.taawunProjectCode, 100],
    ["taawun_project_name", location.taawunProjectName, 255],
    ["zone_type", location.zoneType, 100],
    ["sub_zone", location.subZone, 255],
    ["pis_area", location.pisArea, 255],
    ["residential_units", location.residentialUnits, 100]
  ]) {
    if (value.length > maxLength) throw new Error(`Row ${rowNumber}: ${field} exceeds ${maxLength} characters`);
  }

  const latitudeValue = String(fields.latitude ?? "").trim();
  const longitudeValue = String(fields.longitude ?? "").trim();
  if (Boolean(latitudeValue) !== Boolean(longitudeValue)) {
    throw new Error(`Row ${rowNumber}: latitude and longitude must be provided together`);
  }
  if (latitudeValue) {
    location.latitude = Number(latitudeValue);
    location.longitude = Number(longitudeValue);
    if (!Number.isFinite(location.latitude) || location.latitude < -90 || location.latitude > 90 ||
        !Number.isFinite(location.longitude) || location.longitude < -180 || location.longitude > 180) {
      throw new Error(`Row ${rowNumber}: valid latitude and longitude are required`);
    }
  }
  location.locationKey = makeLocationKey(location.building, location.zoneName, location.category);
  return location;
}

function readWorksheetCell(sheet, rowIndex, columnIndex) {
  const cell = Array.isArray(sheet)
    ? sheet[rowIndex]?.[columnIndex]
    : sheet[XLSX.utils.encode_cell({ r: rowIndex, c: columnIndex })];
  if (cell && typeof cell === "object" && Object.prototype.hasOwnProperty.call(cell, "v")) {
    return cell.v ?? "";
  }
  return cell ?? "";
}

function parseWorkbook(workbook) {
  const locationsByKey = new Map();
  const packagesByKey = new Map();
  const discountsByKey = new Map();
  const packageDiscountLinks = new Map();
  const assignmentsByKey = new Map();
  const locationDiscountAssignments = new Map();
  const rowErrors = [];
  const rowWarnings = [];
  let recognizedSheets = 0;
  const sheets = [];

  for (const sheetName of workbook.SheetNames) {
    const sheet = workbook.Sheets[sheetName];
    if (!sheet) continue;
    if (!sheet["!ref"]) continue;
    const range = XLSX.utils.decode_range(sheet["!ref"]);
    let headerRow = -1;
    let rawHeaders = [];
    for (let rowIndex = range.s.r; rowIndex <= Math.min(range.e.r, range.s.r + 24); rowIndex++) {
      const candidate = [];
      for (let columnIndex = range.s.c; columnIndex <= range.e.c; columnIndex++) {
        candidate.push(normalizeHeader(readWorksheetCell(sheet, rowIndex, columnIndex)));
      }
      if (candidate.some(header => importHeaderToField.has(header))) {
        headerRow = rowIndex;
        rawHeaders = candidate;
        break;
      }
    }
    if (headerRow < 0) continue;

    const hasLocationColumns = rawHeaders.some(header =>
      ["building", "building_name", "tower", "tower_name", "location", "location_name", "ga_id",
        "gaid", "gid", "gid_info", "eid", "location_id", "location_uuid", "record_id",
        "zone_id", "zone_name", "emirate"].includes(header)
    );
    const hasExplicitPackageMarkers = rawHeaders.some(header =>
      ["package_name", "package", "offer_name", "offer", "plan_name", "plan", "product_name",
        "service_plan", "product", "package_code", "package_id", "offer_code", "plan_code",
        "product_code", "sku"].includes(header)
    );
    const hasExplicitPackageNameHeader = rawHeaders.some(header =>
      ["package_name", "package", "offer_name", "offer", "plan_name", "plan", "product_name",
        "service_plan", "product"].includes(header)
    );
    const hasDiscountMarkers = rawHeaders.some(header =>
      ["discount_code", "promo_code", "promotion_code", "discount_name", "promo_name",
        "promotion_name", "discount_details", "discount_description", "discount_text",
        "discount", "promotion", "promotion_details", "promo_details", "discount_value",
        "discount_percent", "discount_percentage", "discount_amount"].includes(header)
    );
    const hasPriceColumn = rawHeaders.some(header =>
      ["price", "monthly_price", "monthly_fee", "amount", "fee"].includes(header)
    );
    const hasDiscountAmountColumn = rawHeaders.some(header =>
      ["discount_value", "discount_percent", "discount_percentage", "discount_amount"].includes(header)
    );
    const headerFields = rawHeaders.map(header => {
      if (["id", "code"].includes(header)) {
        if (hasDiscountMarkers) return "discount_code";
        if (hasExplicitPackageMarkers || hasPriceColumn ||
            (header === "id" && rawHeaders.includes("location_id"))) return "package_code";
        if (hasLocationColumns) return "location_id";
      }
      if (header === "name") {
        if (hasExplicitPackageNameHeader || (hasPriceColumn && !hasDiscountAmountColumn)) return "package_name";
        if (hasDiscountMarkers) return "discount_name";
        if (hasExplicitPackageMarkers) return "package_name";
        if (hasLocationColumns) return "building";
      }
      if (["amount", "fee"].includes(header) && hasDiscountMarkers &&
          !rawHeaders.includes("price") && !rawHeaders.includes("monthly_price") &&
          !rawHeaders.includes("monthly_fee")) {
        return "discount_value";
      }
      return importHeaderToField.get(header) || "";
    });
    const fieldSet = new Set(headerFields.filter(Boolean));
    const hasLocationHeaders = ["building", "ga_id", "location_id", "zone_id", "zone_name", "emirate", "area_type",
      "latitude", "longitude", "retail_4_regions", "retail_16_areas"].some(field => fieldSet.has(field));
    const hasLocationDataHeaders = ["building", "ga_id", "zone_id", "zone_name", "emirate", "area_type",
      "latitude", "longitude", "retail_4_regions", "retail_16_areas"].some(field => fieldSet.has(field));
    const hasPackageHeaders = fieldSet.has("package_name") || fieldSet.has("package_code");
    const hasDiscountHeaders = ["discount_code", "discount_name", "discount_details", "discount_value"]
      .some(field => fieldSet.has(field));
    if (!hasLocationHeaders && !hasPackageHeaders && !hasDiscountHeaders) continue;

    const typeLabels = [];
    if (hasLocationDataHeaders) typeLabels.push("Locations");
    if (hasPackageHeaders || (fieldSet.has("price") && !hasDiscountHeaders)) typeLabels.push("Packages");
    if (hasDiscountHeaders) typeLabels.push("Discounts");
    const sheetSummary = { name: sheetName, type: typeLabels.join(" + "), rows: 0, skipped: 0 };
    sheets.push(sheetSummary);
    recognizedSheets++;
    const inferredCategory = inferLocationCategory(sheetName);

    for (let index = headerRow + 1; index <= range.e.r; index++) {
      const row = [];
      for (let columnIndex = range.s.c; columnIndex <= range.e.c; columnIndex++) {
        row.push(readWorksheetCell(sheet, index, columnIndex));
      }
      if (!row.some(value => String(value ?? "").trim())) continue;

      const fields = {};
      headerFields.forEach((field, columnIndex) => {
        if (field && fields[field] === undefined) fields[field] = row[columnIndex];
      });
      fields.sheet_name = sheetName;
      if (!String(fields.location_category || "").trim() && inferredCategory && !fields.area_type && !fields.zone_type) {
        fields.location_category = inferredCategory;
      }

      const rowNumber = index + 1;
      const context = `${sheetName} row ${rowNumber}`;
      const building = String(fields.building || "").trim();
      const gaId = String(fields.ga_id || "").trim();
      const locationId = String(fields.location_id || "").trim();
      const zoneId = String(fields.zone_id || "").trim();
      const packageCode = String(fields.package_code || "").trim();
      const packageName = String(fields.package_name || "").trim();
      const discountCode = String(fields.discount_code || "").trim();
      const discountDetails = String(fields.discount_details || "").trim();
      const discountValue = String(fields.discount_value || "").trim();
      const discountName = String(fields.discount_name || "").trim() ||
        discountCode || discountDetails || discountValue;
      const hasLocationReference = Boolean(building || gaId || locationId || zoneId);
      const hasLocationDefinition = Boolean(building) && hasLocationHeaders && (
        fieldSet.has("ga_id") || fieldSet.has("location_id") || fieldSet.has("area_type") || fieldSet.has("location_category") ||
        fieldSet.has("emirate") || fieldSet.has("latitude") || fieldSet.has("longitude") ||
        fieldSet.has("retail_4_regions") || fieldSet.has("retail_16_areas") ||
        (!hasPackageHeaders && !hasDiscountHeaders && (fieldSet.has("zone_id") || fieldSet.has("zone_name")))
      );
      const hasPackage = Boolean(packageCode || packageName);
      const hasDiscount = Boolean(discountCode || discountName || discountDetails || discountValue);
      const zoneName = String(fields.zone_name || "").trim();
      const hasLocationTarget = Boolean(building || gaId || locationId || zoneId || zoneName);
      if (!hasLocationTarget && !hasPackage && !hasDiscount) continue;
      sheetSummary.rows++;
      try {
        let location = null;
        if (hasLocationDefinition) {
          location = parseLocationRow(fields, rowNumber);
          const previous = locationsByKey.get(location.locationKey);
          locationsByKey.set(location.locationKey, previous ? {
            ...previous,
            ...Object.fromEntries(Object.entries(location).filter(([, value]) => value !== "" && value !== null))
          } : location);
        } else if (hasLocationHeaders && !hasPackage && !hasDiscount && hasLocationReference) {
          if (!building) {
            const warning = `${context}: skipped because building is missing`;
            rowWarnings.push(warning);
            sheetSummary.skipped++;
            continue;
          }
          location = parseLocationRow(fields, rowNumber);
          locationsByKey.set(location.locationKey, location);
        }

        let packageRecord = null;
        if (hasPackage || (hasDiscount && (packageCode || packageName))) {
          const name = packageName || packageCode;
          if (name.length > 255 || packageCode.length > 100) {
            throw new Error(`Row ${rowNumber}: package name or code exceeds its maximum allowed length`);
          }
          packageRecord = {
            key: `p:${normalizedLocationPart(packageCode || name)}`,
            packageCode,
            packageName: name,
            description: String(fields.description || "").trim(),
          price: parsePrice(fields.price, rowNumber),
          zoneCategories: fields.zone_categories || fields.location_category || fields.area_type || fields.zone_type || "",
          companyNames: fields.company_names || "",
          internetType: String(fields.internet_type || "").trim(),
          buildingMode: String(fields.building_mode || "all").trim()
          };
          const previous = packagesByKey.get(packageRecord.key);
          if (previous) {
            const merged = {
              ...previous,
              ...Object.fromEntries(Object.entries(packageRecord).filter(([, value]) => value !== "" && value !== null))
            };
            if (!packageName) merged.packageName = previous.packageName;
            packagesByKey.set(packageRecord.key, merged);
          } else {
            packagesByKey.set(packageRecord.key, packageRecord);
          }
        }

        let discountRecord = null;
        if (hasDiscount) {
          const name = discountName || discountCode;
          if (name.length > 255 || discountCode.length > 100 || discountDetails.length > 255) {
            throw new Error(`Row ${rowNumber}: discount name, code, or details exceeds its maximum allowed length`);
          }
          const validFrom = parseDate(fields.valid_from, rowNumber, "valid_from");
          const validTo = parseDate(fields.valid_to, rowNumber, "valid_to");
          if (validFrom && validTo && validTo < validFrom) {
            throw new Error(`Row ${rowNumber}: valid_to cannot be before valid_from`);
          }
          const details = discountDetails || (discountValue
            ? `${fields.discount_type ? `${String(fields.discount_type).trim()} ` : ""}${discountValue}`
            : "");
          discountRecord = {
            key: `d:${normalizedLocationPart(discountCode || name)}`,
            discountCode,
            discountName: name,
            discountDetails: details,
            validFrom,
            validTo
          };
          const previous = discountsByKey.get(discountRecord.key);
          discountsByKey.set(discountRecord.key, previous ? {
            ...previous,
            ...Object.fromEntries(Object.entries(discountRecord).filter(([, value]) => value !== "" && value !== null))
          } : discountRecord);
        }

        if (packageRecord && discountRecord) {
          packageDiscountLinks.set(`${packageRecord.key}\u0000${discountRecord.key}`, {
            packageKey: packageRecord.key,
            discountKey: discountRecord.key
          });
        }

        const locationReference = {
          building,
          gaId,
          locationId,
          zoneId,
          zoneName,
          category: location ? location.category : String(fields.location_category || "").trim()
        };
        if (packageRecord && hasLocationTarget) {
          const key = `${packageRecord.key}\u0000${locationId || gaId || `${building}\u0000${zoneId}\u0000${zoneName}\u0000${locationReference.category}`}`;
          assignmentsByKey.set(key, {
            packageKey: packageRecord.key,
            packageName: packageRecord.packageName,
            location: locationReference,
            price: packageRecord.price,
            description: packageRecord.description,
            sourceRow: context
          });
        }
        if (discountRecord && hasLocationTarget) {
          const key = `${discountRecord.key}\u0000${gaId || `${building}\u0000${locationReference.zoneName}`}\u0000${packageRecord?.key || ""}`;
          locationDiscountAssignments.set(key, {
            discountKey: discountRecord.key,
            packageKey: packageRecord?.key || "",
            location: locationReference,
            sourceRow: context
          });
        }
      } catch (error) {
        rowErrors.push(`${context}: ${error.message.replace(/^Row \d+: /, "")}`);
      }
    }
  }

  if (!recognizedSheets) {
    rowErrors.push("No worksheet has recognizable location, package, or discount columns.");
  }
  return {
    locations: Array.from(locationsByKey.values()),
    packages: Array.from(packagesByKey.values()),
    discounts: Array.from(discountsByKey.values()),
    packageDiscountLinks: Array.from(packageDiscountLinks.values()),
    assignments: Array.from(assignmentsByKey.values()).map(assignment => {
      const packageRecord = packagesByKey.get(assignment.packageKey);
      return {
        ...assignment,
        packageName: packageRecord?.packageName || assignment.packageName,
        description: packageRecord?.description || assignment.description,
        price: packageRecord?.price ?? assignment.price
      };
    }),
    locationDiscountAssignments: Array.from(locationDiscountAssignments.values()),
    sheets,
    rowErrors,
    rowWarnings
  };
}

function buildValuesClause(rows, columns) {
  const params = [];
  let parameterIndex = 1;
  const values = rows.map(row =>
    `(${columns.map(column => {
      params.push(row[column]);
      return `$${parameterIndex++}`;
    }).join(", ")})`
  ).join(", ");
  return { values, params };
}

function normalizeOfferRow(row, rowNumber) {
  const fields = {};
  Object.entries(row).forEach(([key, value]) => {
    fields[String(key).trim().toLowerCase().replace(/[\s/-]+/g, "_")] = value;
  });
  const building = String(fields.building || "").trim();
  const zoneName = String(fields.zone_name || fields.zone || "").trim();
  const category = String(fields.location_category || fields.location_package || fields.category || "").trim();
  const offerName = String(fields.offer_name || fields.package_name || fields.offer || "").trim();
  if (!building || !offerName) {
    throw new Error(`Row ${rowNumber}: building and offer_name are required`);
  }
  const price = parsePrice(fields.price, rowNumber);
  const validFrom = parseDate(fields.valid_from, rowNumber, "valid_from");
  const validTo = parseDate(fields.valid_to, rowNumber, "valid_to");
  if (validFrom && validTo && validTo < validFrom) {
    throw new Error(`Row ${rowNumber}: valid_to cannot be before valid_from`);
  }
  const activeText = String(fields.active === undefined || String(fields.active).trim() === "" ? "true" : fields.active)
    .trim().toLowerCase();
  if (!["true", "false", "1", "0", "yes", "no", "active", "inactive"].includes(activeText)) {
    throw new Error(`Row ${rowNumber}: active must be true or false`);
  }
  const discountDetails = String(fields.discount_details || fields.discount || "").trim();
  if (building.length > 255 || zoneName.length > 255 || category.length > 50 ||
      offerName.length > 255 || discountDetails.length > 255) {
    throw new Error(`Row ${rowNumber}: a field exceeds its maximum allowed length`);
  }
  return {
    building,
    zoneName,
    category,
    offerName,
    description: String(fields.description || "").trim(),
    price,
    discountDetails,
    validFrom,
    validTo,
    active: !["false", "0", "no", "inactive"].includes(activeText)
  };
}

function validateOfferInput(body, rowNumber = 1) {
  body = body || {};
  const offer = normalizeOfferRow({
    building: body.building,
    zone_name: body.zone_name,
    location_category: body.location_category,
    offer_name: body.offer_name,
    description: body.description,
    price: body.price,
    discount_details: body.discount_details,
    valid_from: body.valid_from,
    valid_to: body.valid_to,
    active: body.active
  }, rowNumber);
  offer.locationKey = makeLocationKey(offer.building, offer.zoneName, offer.category);
  return offer;
}

async function locationExists(db, offer) {
  const { rowCount } = await db.query(
    `SELECT 1 FROM locations
     WHERE LOWER(BTRIM(building)) = LOWER($1)
       AND LOWER(BTRIM(COALESCE(zone_name, ''))) = LOWER($2)
       AND LOWER(BTRIM(COALESCE(package, ''))) = LOWER($3)
     LIMIT 1`,
    [offer.building, offer.zoneName, offer.category]
  );
  return rowCount > 0;
}

async function savePackageCatalogRow(client, item) {
  const code = item.packageCode || "";
  const description = sanitizePackageDescription(item.description || "");
  const categories = normalizePackageStringList(item.zoneCategories, "Location categories");
  const companies = normalizePackageStringList(item.companyNames, "Company names", 30);
  const internetType = String(item.internetType || "").trim();
  const buildingMode = String(item.buildingMode || "all").trim();
  let result = code
    ? await client.query(
      "SELECT id FROM catalog_packages WHERE LOWER(BTRIM(package_code)) = LOWER($1) LIMIT 1",
      [code]
    )
    : { rows: [] };
  if (!result.rows.length) {
    result = await client.query(
      `SELECT id FROM catalog_packages
       WHERE LOWER(BTRIM(package_name)) = LOWER($1)
         AND ($2 = '' OR package_code IS NULL OR BTRIM(package_code) = '')
       ORDER BY package_code NULLS FIRST LIMIT 1`,
      [item.packageName, code]
    );
  }
  if (result.rows.length) {
    const updated = await client.query(
      `UPDATE catalog_packages SET
         package_code = COALESCE(NULLIF($1, ''), package_code),
         package_name = $2,
         description = COALESCE(NULLIF($3, ''), description),
         price = COALESCE($4, price),
         zone_categories = COALESCE($6::text[], zone_categories),
         company_names = COALESCE($7::text[], company_names),
         internet_type = COALESCE(NULLIF($8, ''), internet_type),
         building_mode = COALESCE(NULLIF($9, ''), building_mode),
         updated_at = CURRENT_TIMESTAMP
       WHERE id = $5 RETURNING id`,
      [code, item.packageName, description, item.price, result.rows[0].id,
        categories.length ? categories : null, companies.length ? companies : null, internetType, categories.length ? buildingMode : ""]
    );
    if (categories.length) await syncPackageLocationLinks(client, updated.rows[0].id, categories, buildingMode, item.locationIds || []);
    return { id: updated.rows[0].id, created: false };
  }
  const inserted = await client.query(
    `INSERT INTO catalog_packages
       (package_code, package_name, description, price, zone_categories, company_names, internet_type, building_mode)
     VALUES (NULLIF($1, ''), $2, $3, $4, $5, $6, $7, $8) RETURNING id`,
    [code, item.packageName, description, item.price, categories, companies, internetType, buildingMode]
  );
  if (categories.length) await syncPackageLocationLinks(client, inserted.rows[0].id, categories, buildingMode, item.locationIds || []);
  return { id: inserted.rows[0].id, created: true };
}

async function saveDiscountCatalogRow(client, item) {
  const code = item.discountCode || "";
  let result = code
    ? await client.query(
      "SELECT id FROM catalog_discounts WHERE LOWER(BTRIM(discount_code)) = LOWER($1) LIMIT 1",
      [code]
    )
    : { rows: [] };
  if (!result.rows.length) {
    result = await client.query(
      `SELECT id FROM catalog_discounts
       WHERE LOWER(BTRIM(discount_name)) = LOWER($1)
         AND ($2 = '' OR discount_code IS NULL OR BTRIM(discount_code) = '')
       ORDER BY discount_code NULLS FIRST LIMIT 1`,
      [item.discountName, code]
    );
  }
  if (result.rows.length) {
    const updated = await client.query(
      `UPDATE catalog_discounts SET
         discount_code = COALESCE(NULLIF($1, ''), discount_code),
         discount_name = $2,
         discount_details = COALESCE(NULLIF($3, ''), discount_details),
         valid_from = COALESCE($4, valid_from),
         valid_to = COALESCE($5, valid_to),
         updated_at = CURRENT_TIMESTAMP
       WHERE id = $6 RETURNING id`,
      [code, item.discountName, item.discountDetails || "", item.validFrom, item.validTo, result.rows[0].id]
    );
    return { id: updated.rows[0].id, created: false };
  }
  const inserted = await client.query(
    `INSERT INTO catalog_discounts (
       discount_code, discount_name, discount_details, valid_from, valid_to
     ) VALUES (NULLIF($1, ''), $2, $3, $4, $5) RETURNING id`,
    [code, item.discountName, item.discountDetails || "", item.validFrom, item.validTo]
  );
  return { id: inserted.rows[0].id, created: true };
}

async function saveOfferCatalogRow(client, item) {
  const code = item.offerCode || "";
  const zoneType = String(item.zoneType || "").trim();
  const companyName = String(item.companyName || "").trim();
  let packageId = String(item.packageId || "").trim();
  const packageName = String(item.packageName || "").trim();
  if (!packageId && packageName) {
    const packageResult = await client.query("SELECT id FROM catalog_packages WHERE LOWER(BTRIM(package_name)) = LOWER($1) LIMIT 1", [packageName]);
    if (!packageResult.rows.length) throw new Error(`Package not found: ${packageName}`);
    packageId = packageResult.rows[0].id;
  }
  if (packageId && !uuidPattern.test(packageId)) throw new Error("Offer import contains an invalid package id");
  let result = code
    ? await client.query("SELECT id FROM catalog_offers WHERE LOWER(BTRIM(offer_code)) = LOWER($1) LIMIT 1", [code])
    : { rows: [] };
  if (!result.rows.length) {
    result = await client.query(
      `SELECT id FROM catalog_offers WHERE LOWER(BTRIM(offer_name)) = LOWER($1)
         AND ($2 = '' OR offer_code IS NULL OR BTRIM(offer_code) = '')
       ORDER BY offer_code NULLS FIRST LIMIT 1`,
      [item.offerName, code]
    );
  }
  if (result.rows.length) {
    const updated = await client.query(
      `UPDATE catalog_offers SET
         offer_code = COALESCE(NULLIF($1, ''), offer_code), offer_name = $2,
         description = COALESCE(NULLIF($3, ''), description),
         valid_from = COALESCE($4, valid_from), valid_to = COALESCE($5, valid_to),
         zone_type = COALESCE(NULLIF($7, ''), zone_type),
         company_name = COALESCE(NULLIF($8, ''), company_name),
         package_id = COALESCE($9::uuid, package_id),
         updated_at = CURRENT_TIMESTAMP
       WHERE id = $6 RETURNING id`,
      [code, item.offerName, item.description || "", item.validFrom, item.validTo, result.rows[0].id, zoneType, companyName, packageId || null]
    );
    return { id: updated.rows[0].id, created: false };
  }
  const inserted = await client.query(
    `INSERT INTO catalog_offers (offer_code, offer_name, description, valid_from, valid_to, zone_type, company_name, package_id)
     VALUES (NULLIF($1, ''), $2, $3, $4, $5, $6, $7, NULLIF($8, '')::uuid) RETURNING id`,
    [code, item.offerName, item.description || "", item.validFrom, item.validTo, zoneType, companyName, packageId]
  );
  return { id: inserted.rows[0].id, created: true };
}

async function findLocationTargets(client, reference) {
  const { building, gaId, locationId, zoneId, zoneName, category } = reference;
  let rows = [];
  if (locationId && uuidPattern.test(locationId)) {
    ({ rows } = await client.query(
      `SELECT id, building, zone_name, package AS location_category, ga_id
       FROM locations WHERE id = $1`,
      [locationId]
    ));
  }
  if (!rows.length && locationId) {
    ({ rows } = await client.query(
      `SELECT id, building, zone_name, package AS location_category, ga_id
       FROM locations WHERE LOWER(BTRIM(COALESCE(ga_id, ''))) = LOWER($1)`,
      [locationId]
    ));
  }
  if (gaId) {
    const result = await client.query(
      `SELECT id, building, zone_name, package AS location_category, ga_id
       FROM locations WHERE LOWER(BTRIM(COALESCE(ga_id, ''))) = LOWER($1)`,
      [gaId]
    );
    if (result.rows.length) rows = result.rows;
  }
  if (!rows.length && building) {
    ({ rows } = await client.query(
      `SELECT id, building, zone_name, package AS location_category, ga_id
       FROM locations
       WHERE LOWER(BTRIM(COALESCE(building, ''))) = LOWER($1)
         AND ($2 = '' OR LOWER(BTRIM(COALESCE(zone_name, ''))) = LOWER($2))
         AND ($3 = '' OR LOWER(BTRIM(COALESCE(package, ''))) = LOWER($3))
         AND ($4 = '' OR BTRIM(COALESCE(zone_id, '')) = $4)`,
      [building, zoneName || "", category || "", zoneId || ""]
    ));
  }
  if (!rows.length && zoneId) {
    ({ rows } = await client.query(
      `SELECT id, building, zone_name, package AS location_category, ga_id
       FROM locations WHERE BTRIM(COALESCE(zone_id, '')) = $1`,
      [zoneId]
    ));
  }
  if (!rows.length && zoneName) {
    ({ rows } = await client.query(
      `SELECT id, building, zone_name, package AS location_category, ga_id
       FROM locations
       WHERE LOWER(BTRIM(COALESCE(zone_name, ''))) = LOWER($1)
         AND ($2 = '' OR LOWER(BTRIM(COALESCE(package, ''))) = LOWER($2))`,
      [zoneName, category || ""]
    ));
  }
  return Array.from(new Map(rows.map(row => [row.id, row])).values());
}

async function refreshOfferDiscountText(client, offerIds) {
  const uniqueIds = Array.from(new Set(offerIds));
  if (!uniqueIds.length) return;
  const { rows } = await client.query(
    `SELECT lod.offer_id, STRING_AGG(
       CASE WHEN BTRIM(cd.discount_details) = '' THEN cd.discount_name
            ELSE cd.discount_name || ': ' || cd.discount_details END,
       '; ' ORDER BY cd.discount_name
     ) AS details
     FROM location_offer_discounts lod
     JOIN catalog_discounts cd ON cd.id = lod.discount_id
     WHERE lod.offer_id = ANY($1::uuid[])
     GROUP BY lod.offer_id`,
    [uniqueIds]
  );
  if (rows.some(row => String(row.details || "").length > 255)) {
    throw new Error("Combined discounts exceed 255 characters for an offer; shorten the discount details and retry.");
  }
  if (!rows.length) return;
  const values = buildValuesClause(rows.map(row => ({
    offer_id: row.offer_id,
    details: row.details
  })), ["offer_id", "details"]);
  await client.query(
    `UPDATE location_offers lo SET discount_details = incoming.details
     FROM (VALUES ${values.values}) AS incoming(offer_id, details)
     WHERE lo.id = incoming.offer_id`,
    values.params
  );
}

router.get("/locations-by-category", canViewOffers, async (req, res) => {
  const selectedCategory = String(req.query.category || "").trim();
  const requestedPage = String(req.query.page || "1");
  const parsedPage = Number.parseInt(requestedPage, 10);
  if (selectedCategory.length > 100) {
    return res.status(400).json({ error: "Category name is too long" });
  }
  if (!/^\d+$/.test(requestedPage) || !Number.isSafeInteger(parsedPage) || parsedPage < 1) {
    return res.status(400).json({ error: "Page must be a positive integer" });
  }

  try {
    const { rows: categories } = await query(
      `SELECT COALESCE(NULLIF(BTRIM(package), ''), 'Uncategorized') AS category,
              COUNT(*)::int AS location_count
         FROM locations
        WHERE building IS NOT NULL AND BTRIM(building) <> ''
        GROUP BY 1
        ORDER BY 1`
    );

    let locations = [];
    let page = selectedCategory ? parsedPage : 1;
    let totalPages = 0;
    if (selectedCategory) {
      const selectedCategoryCount = categories.find(item => item.category === selectedCategory)?.location_count || 0;
      totalPages = Math.ceil(selectedCategoryCount / categoryLocationsPageSize);
      page = totalPages ? Math.min(page, totalPages) : 1;
      const offset = (page - 1) * categoryLocationsPageSize;
      ({ rows: locations } = await query(
        `SELECT id, building, zone_name,
                COALESCE(NULLIF(BTRIM(package), ''), 'Uncategorized') AS location_category,
                ga_id, emirate, zone_id, area_type, retail_4_regions, retail_16_areas,
                residential_units, latitude, longitude
           FROM locations
          WHERE building IS NOT NULL AND BTRIM(building) <> ''
            AND COALESCE(NULLIF(BTRIM(package), ''), 'Uncategorized') = $1
          ORDER BY LOWER(BTRIM(building)), LOWER(BTRIM(COALESCE(zone_name, ''))), id
          LIMIT $2 OFFSET $3`,
        [selectedCategory, categoryLocationsPageSize, offset]
      ));
    }

    res.json({
      categories,
      selectedCategory,
      locations,
      page,
      pageSize: categoryLocationsPageSize,
      totalPages,
      total: categories.reduce((sum, item) => sum + item.location_count, 0)
    });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

router.get("/geocode", canManageOffers, async (req, res) => {
  const address = String(req.query.q || "").trim();
  if (address.length < 3) return res.json({ suggestions: [], lookup_available: Boolean(process.env.MAPTILER_API_KEY) });
  const apiKey = process.env.MAPTILER_API_KEY;
  if (!apiKey) return res.status(503).json({ error: "Address lookup is not configured. Enter the location fields manually." });
  try {
    const params = new URLSearchParams({ key: apiKey, limit: "6", language: "en", autocomplete: "true" });
    const response = await fetch(`https://api.maptiler.com/geocoding/${encodeURIComponent(address)}.json?${params}`, { signal: AbortSignal.timeout(8000) });
    if (!response.ok) return res.status(502).json({ error: `Address lookup returned HTTP ${response.status}` });
    const data = await response.json();
    const contextValue = (feature, types) => {
      const values = feature.context || [];
      for (const type of types) {
        const match = values.find(item => String(item.id || "").startsWith(`${type}.`));
        if (match?.text) return match.text;
      }
      return "";
    };
    const suggestions = (data.features || []).map(feature => {
      const center = feature.center || [];
      const type = Array.isArray(feature.place_type) ? feature.place_type[0] || "" : "";
      const areaName = contextValue(feature, ["neighborhood", "locality"]);
      const zoneName = contextValue(feature, ["place", "district", "region"]);
      const country = contextValue(feature, ["country"]);
      const emirate = contextValue(feature, ["region"]);
      const subZone = contextValue(feature, ["neighborhood"]);
      return {
        source: "maptiler",
        building: String(feature.text || feature.properties?.name || "").slice(0, 255),
        full_address: String(feature.place_name || feature.text || "").slice(0, 2000),
        area_name: areaName || String(feature.text || "").slice(0, 255),
        zone_name: zoneName,
        sub_zone: subZone,
        zone_type: type,
        // The geocoder classifies the zone/feature; it cannot infer whether
        // the area is residential, retail, commercial, etc.
        area_type: "",
        emirate,
        country,
        postal_code: contextValue(feature, ["postcode"]),
        latitude: Number.isFinite(Number(center[1])) ? Number(center[1]) : null,
        longitude: Number.isFinite(Number(center[0])) ? Number(center[0]) : null,
        provider_place_id: feature.id || ""
      };
    }).filter(feature => feature.full_address);
    res.json({ suggestions, lookup_available: true });
  } catch (error) {
    res.status(502).json({ error: `Address lookup failed: ${error.message}` });
  }
});

router.get("/locations", canManageOffers, async (req, res) => {
  const search = String(req.query.q || "").trim();
  if (search.length < 2) return res.json([]);
  try {
    const term = `%${search}%`;
    const { rows } = await query(
      `SELECT DISTINCT ON (
         LOWER(BTRIM(building)),
         LOWER(BTRIM(COALESCE(zone_name, ''))),
         LOWER(BTRIM(COALESCE(package, '')))
       ) id, building, area_name, zone_name, sub_zone, package AS location_category, ga_id, cid, latitude, longitude,
         emirate, zone_id, zone_type, area_type, full_address, country, postal_code, retail_4_regions, retail_16_areas,
         taawun_project_code, taawun_project_name, zone_type, sub_zone, pis_area
       FROM locations
       WHERE active = TRUE AND building IS NOT NULL AND BTRIM(building) <> ''
         AND (building ILIKE $1 OR area_name ILIKE $1 OR zone_name ILIKE $1 OR sub_zone ILIKE $1
           OR zone_type ILIKE $1 OR ga_id ILIKE $1 OR cid ILIKE $1 OR package ILIKE $1
           OR emirate ILIKE $1 OR zone_id ILIKE $1 OR full_address ILIKE $1
           OR country ILIKE $1 OR postal_code ILIKE $1 OR retail_4_regions ILIKE $1
           OR retail_16_areas ILIKE $1 OR taawun_project_name ILIKE $1
           OR zone_type ILIKE $1 OR sub_zone ILIKE $1 OR pis_area ILIKE $1)
       ORDER BY
         LOWER(BTRIM(building)),
         LOWER(BTRIM(COALESCE(zone_name, ''))),
         LOWER(BTRIM(COALESCE(package, ''))),
         (latitude IS NULL OR longitude IS NULL),
         building
       LIMIT 50`,
      [term]
    );
    res.json(rows);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Locations Management list: alehda add ki gayi (aur imported) tamam
// locations ki paged list — har row se seedha Link / Delete kiya ja sakta hai.
router.get("/location-filter-options", canViewOffers, async (req, res) => {
  try {
    const [{ rows: zones }, { rows: categories }] = await Promise.all([
      query(`SELECT DISTINCT BTRIM(zone_name) AS value FROM locations
              WHERE NULLIF(BTRIM(zone_name), '') IS NOT NULL ORDER BY value`),
      query(`SELECT DISTINCT COALESCE(NULLIF(BTRIM(package), ''), NULLIF(BTRIM(zone_type), ''), NULLIF(BTRIM(area_type), '')) AS value
               FROM locations
              WHERE COALESCE(NULLIF(BTRIM(package), ''), NULLIF(BTRIM(zone_type), ''), NULLIF(BTRIM(area_type), '')) IS NOT NULL
              ORDER BY value`)
    ]);
    res.json({ zones: zones.map(row => row.value), categories: categories.map(row => row.value) });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Combined search expression over all location text fields. Backed by the
// idx_locations_search_trgm GIN index (migration 57) so $term ILIKE searches
// stay fast even though locations has ~279k rows.
const LOCATION_SEARCH_EXPR = `(COALESCE(building::text, '') || ' ' || COALESCE(full_address::text, '') || ' ' || COALESCE(area_name::text, '') || ' ' || COALESCE(zone_name::text, '') || ' ' || COALESCE(sub_zone::text, '') || ' ' || COALESCE(zone_type::text, '') || ' ' || COALESCE(area_type::text, '') || ' ' || COALESCE(package::text, '') || ' ' || COALESCE(emirate::text, '') || ' ' || COALESCE(country::text, '') || ' ' || COALESCE(postal_code::text, '') || ' ' || COALESCE(ga_id::text, '') || ' ' || COALESCE(cid::text, '') || ' ' || COALESCE(zone_id::text, '') || ' ' || COALESCE(retail_4_regions::text, '') || ' ' || COALESCE(retail_16_areas::text, ''))`;
const LOCATION_SEARCH_EXPR_L = LOCATION_SEARCH_EXPR.replace(/COALESCE\((\w+)::text/g, "COALESCE(l.$1::text");

router.get("/all-locations", canViewOffers, async (req, res) => {
  const search = String(req.query.q || "").trim();
  const parsedPage = Number.parseInt(String(req.query.page || "1"), 10);
  const page = Number.isInteger(parsedPage) && parsedPage >= 1 ? parsedPage : 1;
  const requestedPageSize = Number.parseInt(String(req.query.pageSize || "50"), 10);
  const pageSize = [25, 50, 100].includes(requestedPageSize) ? requestedPageSize : 50;
  const zoneFilter = String(req.query.zone_name || "").trim();
  const categoryFilter = String(req.query.location_category || "").trim();
  const statusFilter = String(req.query.status || "").trim().toLowerCase();
  try {
    const term = `%${search}%`;
    const values = [search, term, zoneFilter, categoryFilter];
    const conditions = [
      "building IS NOT NULL AND BTRIM(building) <> ''",
      `($1 = '' OR ${LOCATION_SEARCH_EXPR} ILIKE $2)`,
      "($3 = '' OR LOWER(BTRIM(COALESCE(zone_name, ''))) = LOWER($3))",
      "($4 = '' OR LOWER(COALESCE(NULLIF(BTRIM(package), ''), NULLIF(BTRIM(zone_type), ''), NULLIF(BTRIM(area_type), ''))) = LOWER($4))"
    ];
    if (statusFilter === "active" || statusFilter === "draft") {
      values.push(statusFilter === "active");
      conditions.push(`active = $${values.length}`);
    }
    const where = `WHERE ${conditions.join(" AND ")}`;
    const offset = (page - 1) * pageSize;
    const [countRowsRes, dataRes] = await Promise.all([
      query(
        `SELECT COUNT(*)::int AS total FROM locations ${where}`,
        values
      ),
      query(
        `SELECT id, building, zone_name,
                COALESCE(NULLIF(BTRIM(package), ''), NULLIF(BTRIM(zone_type), ''), NULLIF(BTRIM(area_type), '')) AS location_category, ga_id,
                area_name, cid, COALESCE(NULLIF(BTRIM(package), ''), NULLIF(BTRIM(zone_type), ''), NULLIF(BTRIM(area_type), '')) AS zone_type,
                COALESCE(NULLIF(BTRIM(package), ''), NULLIF(BTRIM(zone_type), ''), NULLIF(BTRIM(area_type), '')) AS area_type, emirate, zone_id, sub_zone,
                full_address, country, postal_code, retail_4_regions, retail_16_areas,
                residential_units, latitude, longitude, active
           FROM locations
           ${where}
          ORDER BY building, zone_name, id
          LIMIT $${values.length + 1} OFFSET $${values.length + 2}`,
        [...values, pageSize, offset]
      )
    ]);
    const total = countRowsRes.rows[0].total;
    const rows = dataRes.rows;
    res.json({ rows, total, page, pageSize, totalPages: Math.max(1, Math.ceil(total / pageSize)) });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// All Feeds: pehle tab ki combined list — bani hui feeds (Location Offer
// rows: location + offer + package/discount agar link hain) PLUS wo
// locations jinke paas abhi koi feed nahi bani (has_feed=false, taake unpar
// seedha "Add Feed" kiya ja sakay). Package/discount lazmi nahi: sirf
// location+offer name se bani feed bhi yahan show hoti hai.
router.get("/feeds", canViewOffers, async (req, res) => {
  const search = String(req.query.q || "").trim();
  const parsedPage = Number.parseInt(String(req.query.page || "1"), 10);
  const page = Number.isInteger(parsedPage) && parsedPage >= 1 ? parsedPage : 1;
  const parsedPageSize = Number.parseInt(String(req.query.pageSize || "20"), 10);
  const pageSize = Number.isInteger(parsedPageSize) && parsedPageSize >= 1 && parsedPageSize <= 100
    ? parsedPageSize
    : 20;
  try {
    const term = `%${search}%`;
    const offset = (page - 1) * pageSize;
    const feedWhere = `
      WHERE ($1 = '' OR lo.building ILIKE $2 OR lo.zone_name ILIKE $2
        OR lo.location_category ILIKE $2 OR lo.offer_name ILIKE $2
        OR co.offer_name ILIKE $2 OR co.offer_code ILIKE $2
        OR cp.package_name ILIKE $2 OR cp.package_code ILIKE $2
        OR l.emirate ILIKE $2 OR l.ga_id ILIKE $2 OR l.zone_id ILIKE $2
        OR l.full_address ILIKE $2 OR l.country ILIKE $2 OR l.postal_code ILIKE $2
        OR EXISTS (
          SELECT 1 FROM location_offer_discounts lod
          JOIN catalog_discounts cd ON cd.id = lod.discount_id
          WHERE lod.offer_id = lo.id AND cd.discount_name ILIKE $2
        ))`;
    const feedFrom = `
      FROM location_offers lo
      LEFT JOIN locations l ON l.id = lo.location_id
      LEFT JOIN catalog_packages cp ON cp.id = lo.package_id
      LEFT JOIN catalog_offers co ON co.id = lo.catalog_offer_id`;
    const feedCols = `
      lo.id, lo.building, lo.zone_name, lo.location_category,
      lo.offer_name, co.offer_name AS catalog_offer_name, lo.description, lo.price, lo.discount_details,
      lo.valid_from, lo.valid_to, lo.active, lo.location_id, lo.package_id,
      lo.catalog_offer_id, l.emirate, l.ga_id, l.zone_id, l.area_type,
      l.full_address, l.country, l.postal_code,
      cp.package_name, cp.package_code,
      COALESCE((
        SELECT STRING_AGG(cd.discount_name, ', ' ORDER BY cd.discount_name)
          FROM location_offer_discounts lod
          JOIN catalog_discounts cd ON cd.id = lod.discount_id
         WHERE lod.offer_id = lo.id
      ), '') AS discount_names,
      (SELECT COUNT(*)::int FROM location_offer_discounts lod WHERE lod.offer_id = lo.id) AS discount_count,
      TRUE AS has_feed,
      cp.package_name AS available_packages`;
    const matchedCtes = `
      matched_pkg AS (
        SELECT cp.id FROM catalog_packages cp
         WHERE $1 <> '' AND cp.package_name ILIKE $2
        UNION
        SELECT cp.id FROM catalog_packages cp
          JOIN catalog_discounts cd ON cd.package_id = cp.id
         WHERE $1 <> '' AND cd.discount_name ILIKE $2
        UNION
        SELECT cp.id FROM catalog_packages cp
          JOIN package_discount_links pdl ON pdl.package_id = cp.id
          JOIN catalog_discounts cd ON cd.id = pdl.discount_id
         WHERE $1 <> '' AND cd.discount_name ILIKE $2
      ),
      matched_cat AS (
        SELECT DISTINCT unnest(cp.zone_categories) AS cat
          FROM catalog_packages cp
          JOIN matched_pkg mp ON mp.id = cp.id
         WHERE cp.building_mode = 'all' AND cp.active = TRUE
      ),
      matched AS (
        SELECT lp.location_id FROM location_packages lp
          JOIN matched_pkg mp ON mp.id = lp.package_id
        UNION
        SELECT l3.id FROM locations l3 WHERE l3.package IN (SELECT cat FROM matched_cat)
        UNION
        SELECT lpd.location_id FROM location_package_discounts lpd
          JOIN catalog_discounts cd ON cd.id = lpd.discount_id
         WHERE $1 <> '' AND cd.discount_name ILIKE $2
      )`;
    const locWhere = `
      WHERE l.active = TRUE
        AND ($1 = '' OR ${LOCATION_SEARCH_EXPR_L} ILIKE $2
         OR l.id IN (SELECT location_id FROM matched))
        AND NOT EXISTS (SELECT 1 FROM location_offers lo4 WHERE lo4.location_id = l.id)
        AND NOT EXISTS (
          SELECT 1 FROM location_offers lo5
           WHERE NULLIF(BTRIM(lo5.building), '') IS NOT NULL
             AND LOWER(BTRIM(lo5.building)) = LOWER(BTRIM(l.building))
             AND LOWER(BTRIM(COALESCE(lo5.zone_name, ''))) = LOWER(BTRIM(COALESCE(l.zone_name, '')))
             AND LOWER(BTRIM(COALESCE(lo5.location_category, ''))) = LOWER(BTRIM(COALESCE(l.package, '')))
        )`;
    const [feedSliceRes, feedCountRes, locCountRes] = await Promise.all([
      query(
        `SELECT ${feedCols}
           ${feedFrom}
           ${feedWhere}
          ORDER BY lo.building, lo.zone_name, lo.offer_name NULLS LAST, cp.package_name NULLS LAST
          LIMIT $3 OFFSET $4`,
        [search, term, pageSize, offset]
      ),
      query(`SELECT COUNT(*)::int AS c ${feedFrom} ${feedWhere}`, [search, term]),
      query(`WITH ${matchedCtes} SELECT COUNT(*)::int AS c FROM locations l ${locWhere}`, [search, term])
    ]);
    const feedRows = feedSliceRes.rows;
    const feedsTotal = feedCountRes.rows[0].c;
    const locTotal = locCountRes.rows[0].c;
    const locLimit = pageSize - feedRows.length;
    const locOffset = Math.max(0, offset - feedsTotal);
    let locRows = [];
    if (locLimit > 0) {
      const { rows } = await query(
        `WITH ${matchedCtes}, sliced AS (
           SELECT l.id, l.building, l.zone_name, l.package, l.emirate, l.ga_id,
                  l.zone_id, l.area_type, l.full_address, l.country, l.postal_code
             FROM locations l
             ${locWhere}
            ORDER BY l.building, l.zone_name, l.id
            LIMIT $3 OFFSET $4
         ),
         pkg_one AS (
           SELECT s.id AS location_id, cp.id AS package_id, cp.package_name, cp.package_code, cp.price
             FROM sliced s
             JOIN location_packages lp ON lp.location_id = s.id
             JOIN catalog_packages cp ON cp.id = lp.package_id
           UNION
           SELECT s.id, cp.id, cp.package_name, cp.package_code, cp.price
             FROM sliced s
             JOIN catalog_packages cp
               ON cp.building_mode = 'all' AND cp.active = TRUE AND s.package = ANY(cp.zone_categories)
         ),
         pkg_agg AS (
           SELECT location_id,
                  ARRAY_AGG(DISTINCT package_id) AS package_ids,
                  ARRAY_AGG(DISTINCT package_name ORDER BY package_name) AS package_names,
                  COUNT(DISTINCT package_id)::int AS pkg_count,
                  MIN(price) AS min_price,
                  CASE WHEN COUNT(DISTINCT package_id) = 1 THEN MIN(package_code) END AS single_code
             FROM pkg_one
            GROUP BY location_id
         ),
         disc_direct AS (
           SELECT lpd.location_id,
                  ARRAY_AGG(DISTINCT cd.id) AS discount_ids,
                  ARRAY_AGG(DISTINCT cd.discount_name ORDER BY cd.discount_name) AS discount_names,
                  ARRAY_AGG(DISTINCT cd.discount_details ORDER BY cd.discount_details)
                    FILTER (WHERE NULLIF(BTRIM(cd.discount_details), '') IS NOT NULL) AS discount_details,
                  MIN(cd.valid_from) AS valid_from, MAX(cd.valid_to) AS valid_to
             FROM sliced s
             JOIN location_package_discounts lpd ON lpd.location_id = s.id
             JOIN catalog_discounts cd ON cd.id = lpd.discount_id
            GROUP BY lpd.location_id
         ),
         pkg_disc AS (
           SELECT cp.id AS package_id,
                  ARRAY_AGG(DISTINCT cd.id) AS discount_ids,
                  ARRAY_AGG(DISTINCT cd.discount_name ORDER BY cd.discount_name) AS discount_names,
                  ARRAY_AGG(DISTINCT cd.discount_details ORDER BY cd.discount_details)
                    FILTER (WHERE NULLIF(BTRIM(cd.discount_details), '') IS NOT NULL) AS discount_details,
                  MIN(cd.valid_from) AS valid_from, MAX(cd.valid_to) AS valid_to
             FROM catalog_packages cp
             JOIN catalog_discounts cd
               ON cd.package_id = cp.id
               OR EXISTS (SELECT 1 FROM package_discount_links pdl WHERE pdl.package_id = cp.id AND pdl.discount_id = cd.id)
            GROUP BY cp.id
         )
         SELECT CAST(NULL AS uuid) AS id, s.building, s.zone_name, s.package AS location_category,
                NULL AS offer_name, NULL AS catalog_offer_name, NULL AS description,
                CASE WHEN pa.pkg_count = 1 THEN pa.min_price END AS price,
                COALESCE(array_to_string(mdisc.discount_details, ' | '), '') AS discount_details,
                LEAST(dd.valid_from, pda.valid_from) AS valid_from,
                GREATEST(dd.valid_to, pda.valid_to) AS valid_to,
                TRUE AS active, s.id AS location_id, CAST(NULL AS uuid) AS package_id,
                CAST(NULL AS uuid) AS catalog_offer_id, s.emirate, s.ga_id, s.zone_id, s.area_type,
                s.full_address, s.country, s.postal_code,
                CASE WHEN pa.pkg_count = 1 THEN pa.package_names[1] END AS package_name,
                CASE WHEN pa.pkg_count = 1 THEN pa.single_code END AS package_code,
                COALESCE(array_to_string(mdisc.discount_names, ', '), '') AS discount_names,
                COALESCE(cardinality(mdisc.discount_ids), 0) AS discount_count,
                FALSE AS has_feed,
                CASE WHEN pa.pkg_count > 0 THEN array_to_string(pa.package_names, ', ') END AS available_packages
           FROM sliced s
           LEFT JOIN pkg_agg pa ON pa.location_id = s.id
           LEFT JOIN disc_direct dd ON dd.location_id = s.id
           LEFT JOIN LATERAL (
             SELECT (SELECT ARRAY_AGG(DISTINCT x ORDER BY x)
                       FROM (SELECT unnest(pda2.discount_ids) AS x FROM pkg_disc pda2
                              WHERE pda2.package_id = ANY(COALESCE(pa.package_ids, ARRAY[]::uuid[]))) u) AS discount_ids,
                    (SELECT ARRAY_AGG(DISTINCT x ORDER BY x)
                       FROM (SELECT unnest(pda2.discount_names) AS x FROM pkg_disc pda2
                              WHERE pda2.package_id = ANY(COALESCE(pa.package_ids, ARRAY[]::uuid[]))) u) AS discount_names,
                    (SELECT ARRAY_AGG(DISTINCT x ORDER BY x)
                       FROM (SELECT unnest(pda2.discount_details) AS x FROM pkg_disc pda2
                              WHERE pda2.package_id = ANY(COALESCE(pa.package_ids, ARRAY[]::uuid[]))
                                AND pda2.discount_details IS NOT NULL) u) AS discount_details,
                    (SELECT MIN(pda2.valid_from) FROM pkg_disc pda2
                      WHERE pda2.package_id = ANY(COALESCE(pa.package_ids, ARRAY[]::uuid[]))) AS valid_from,
                    (SELECT MAX(pda2.valid_to) FROM pkg_disc pda2
                      WHERE pda2.package_id = ANY(COALESCE(pa.package_ids, ARRAY[]::uuid[]))) AS valid_to
           ) pda ON TRUE
           LEFT JOIN LATERAL (
             SELECT (SELECT ARRAY_AGG(DISTINCT x ORDER BY x)
                       FROM unnest(COALESCE(dd.discount_ids, ARRAY[]::uuid[]) || COALESCE(pda.discount_ids, ARRAY[]::uuid[])) AS x) AS discount_ids,
                    (SELECT ARRAY_AGG(DISTINCT x ORDER BY x)
                       FROM unnest(COALESCE(dd.discount_names, ARRAY[]::text[]) || COALESCE(pda.discount_names, ARRAY[]::text[])) AS x) AS discount_names,
                    (SELECT ARRAY_AGG(DISTINCT x ORDER BY x)
                       FROM unnest(COALESCE(dd.discount_details, ARRAY[]::text[]) || COALESCE(pda.discount_details, ARRAY[]::text[])) AS x) AS discount_details
           ) mdisc ON TRUE
          ORDER BY s.building, s.zone_name, s.id`,
        [search, term, locLimit, locOffset]
      );
      locRows = rows;
    }
    const rows = [...feedRows, ...locRows];
    const total = feedsTotal + locTotal;
    res.json({
      rows,
      total,
      feeds_count: feedsTotal,
      page,
      pageSize,
      totalPages: Math.max(1, Math.ceil(total / pageSize))
    });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Automatic pricing plans are generated from every active saved package.
router.get("/auto-feeds", canManageOffers, async (req, res) => {
  const search = String(req.query.q || "").trim();
  const parsedPage = Number.parseInt(String(req.query.page || "1"), 10);
  const page = Number.isInteger(parsedPage) && parsedPage > 0 ? parsedPage : 1;
  const parsedSize = Number.parseInt(String(req.query.pageSize || "20"), 10);
  const pageSize = Number.isInteger(parsedSize) && parsedSize > 0 && parsedSize <= 100 ? parsedSize : 20;
  const term = `%${search}%`;
  const base = `
    WITH promotions AS (
      SELECT o.id, o.offer_name AS name, o.description AS details, o.zone_type, o.company_name,
             o.package_id, o.valid_from, o.valid_to
        FROM catalog_offers o WHERE o.active = TRUE
      UNION
      SELECT DISTINCT d.id, d.discount_name AS name, d.discount_details AS details, d.zone_type, d.company_name,
             d.package_id, d.valid_from, d.valid_to
        FROM catalog_discounts d
       WHERE d.active = TRUE
    ), generated AS (
      SELECT p.id AS package_id, p.package_name, p.package_code, p.description, p.price,
             p.building_mode, p.zone_categories,
             ARRAY_TO_STRING(p.company_names, ', ') AS company_names,
             zones.zone_names,
             COALESCE(promo.promotion_names, '') AS promotion_names,
             COALESCE(promo.promotion_details, '') AS promotion_details,
             COALESCE(promo.promotion_count, 0)::int AS promotion_count,
             promo.valid_from, promo.valid_to
        FROM catalog_packages p
        LEFT JOIN LATERAL (
          SELECT STRING_AGG(DISTINCT NULLIF(BTRIM(l.package), ''),
                             ', ' ORDER BY NULLIF(BTRIM(l.package), '')) AS zone_names
            FROM locations l
           WHERE l.active = TRUE AND NULLIF(BTRIM(l.building), '') IS NOT NULL
             AND ((p.building_mode = 'all' AND l.package = ANY(p.zone_categories))
               OR (p.building_mode = 'selected' AND EXISTS (
                 SELECT 1 FROM location_packages lp WHERE lp.package_id = p.id AND lp.location_id = l.id
               )))
        ) zones ON TRUE
        LEFT JOIN LATERAL (
          SELECT STRING_AGG(DISTINCT promo.name, ', ' ORDER BY promo.name) AS promotion_names,
                 STRING_AGG(DISTINCT NULLIF(promo.details, ''), ' | ' ORDER BY NULLIF(promo.details, ''))
                   FILTER (WHERE NULLIF(promo.details, '') IS NOT NULL) AS promotion_details,
                 COUNT(DISTINCT promo.id)::int AS promotion_count,
                 MIN(promo.valid_from) AS valid_from, MAX(promo.valid_to) AS valid_to
            FROM promotions promo
           WHERE (promo.package_id = p.id
             OR EXISTS (SELECT 1 FROM package_discount_links pdl WHERE pdl.discount_id = promo.id AND pdl.package_id = p.id)
             OR (promo.package_id IS NULL
               AND (NULLIF(BTRIM(promo.zone_type), '') IS NOT NULL OR NULLIF(BTRIM(promo.company_name), '') IS NOT NULL)))
             AND (NULLIF(BTRIM(promo.zone_type), '') IS NULL OR promo.zone_type = ANY(p.zone_categories))
             AND (NULLIF(BTRIM(promo.company_name), '') IS NULL OR promo.company_name = ANY(p.company_names))
        ) promo ON TRUE
       WHERE p.active = TRUE
         AND ($1 = '' OR p.package_name ILIKE $2 OR p.package_code ILIKE $2 OR p.description ILIKE $2
           OR ARRAY_TO_STRING(p.company_names, ', ') ILIKE $2 OR zones.zone_names ILIKE $2
           OR promo.promotion_names ILIKE $2 OR promo.promotion_details ILIKE $2)
    )`;
  try {
    const { rows } = await query(
      `${base} SELECT (COUNT(*) OVER())::int AS total,
              (COUNT(*) FILTER (WHERE promotion_count > 0) OVER())::int AS with_promotions,
              ROW_NUMBER() OVER (ORDER BY package_name, package_id)::int AS row_number,
              generated.* FROM generated ORDER BY package_name, package_id
         LIMIT $3 OFFSET $4`,
      [search, term, pageSize, (page - 1) * pageSize]
    );
    const total = rows[0]?.total || 0;
    const withPromotions = rows[0]?.with_promotions || 0;
    rows.forEach(row => { delete row.total; delete row.with_promotions; });
    res.json({
      rows, total, with_promotions: withPromotions,
      page, pageSize, totalPages: Math.max(1, Math.ceil(total / pageSize))
    });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

router.get("/offer-packages", canViewOffers, async (req, res) => {
  try {
    const { rows } = await query(
      `SELECT l.id AS location_id, l.building, l.zone_name,
              COALESCE(NULLIF(TRIM(l.package), ''), 'Uncategorized') AS location_category,
              lo.id AS offer_id, lo.offer_name AS package_name, lo.description, lo.price,
              lo.discount_details, lo.valid_from, lo.valid_to, lo.active
         FROM locations l
         LEFT JOIN location_offers lo
           ON (LOWER(BTRIM(lo.building)) = LOWER(BTRIM(l.building))
            AND LOWER(BTRIM(COALESCE(lo.zone_name, ''))) = LOWER(BTRIM(COALESCE(l.zone_name, '')))
            AND LOWER(BTRIM(COALESCE(lo.location_category, ''))) = LOWER(BTRIM(COALESCE(l.package, ''))))
            OR (LOWER(BTRIM(lo.building)) = LOWER(BTRIM(l.building)) AND lo.location_id IS NOT NULL AND l.package IS NULL)
        WHERE l.building IS NOT NULL AND BTRIM(l.building) <> ''
        ORDER BY l.building, l.zone_name
        LIMIT 5000`
    );
    res.json(rows);
  } catch (error) {
    console.error("offer-packages error:", error);
    res.status(500).json({ error: error.message });
  }
});

router.get("/catalog", canViewOffers, async (req, res) => {
  try {
    const [{ rows: packages }, { rows: discounts }, { rows: offers }] = await Promise.all([
      query(
      `SELECT p.id, p.package_code, p.package_name, p.description, p.price, p.active,
           p.zone_categories, p.company_names, p.internet_type, p.building_mode,
           COALESCE((SELECT ARRAY_AGG(lp.location_id ORDER BY lp.location_id)
                       FROM location_packages lp WHERE lp.package_id = p.id AND p.building_mode = 'selected'), '{}'::uuid[]) AS location_ids,
           COALESCE((SELECT JSONB_AGG(JSONB_BUILD_OBJECT('id', l.id, 'building', l.building, 'zone_name', l.zone_name, 'location_category', l.package))
                       FROM location_packages lp JOIN locations l ON l.id = lp.location_id
                      WHERE lp.package_id = p.id AND p.building_mode = 'selected'), '[]'::jsonb) AS locations,
           CASE WHEN p.building_mode = 'all'
             THEN (SELECT COUNT(*)::int FROM locations l WHERE l.active = TRUE AND l.package = ANY(p.zone_categories))
             ELSE (SELECT COUNT(*)::int FROM location_packages lp WHERE lp.package_id = p.id)
           END AS assigned_building_count,
           (SELECT COUNT(*)::int FROM package_discount_links pdl WHERE pdl.package_id = p.id) AS discount_count,
           (SELECT COUNT(DISTINCT lo.location_key)::int FROM location_offers lo WHERE lo.package_id = p.id) AS location_count
         FROM catalog_packages p
         ORDER BY p.package_name`
      ),
      query(
        `SELECT d.id, d.discount_code, d.discount_name, d.discount_details,
           d.valid_from, d.valid_to, d.active, d.zone_type, d.company_name, d.package_id,
           (SELECT package_name FROM catalog_packages WHERE id = d.package_id) AS package_name,
           COUNT(DISTINCT pdl.package_id)::int AS package_count,
           COUNT(DISTINCT lod.offer_id)::int AS offer_count
         FROM catalog_discounts d
         LEFT JOIN package_discount_links pdl ON pdl.discount_id = d.id
         LEFT JOIN location_offer_discounts lod ON lod.discount_id = d.id
         GROUP BY d.id
         ORDER BY d.discount_name`
      ),
      query(
        `SELECT o.id, o.offer_code, o.offer_name, o.description, o.valid_from, o.valid_to, o.active,
           o.zone_type, o.company_name, o.package_id,
           (SELECT package_name FROM catalog_packages WHERE id = o.package_id) AS package_name,
           COUNT(DISTINCT lo.id)::int AS feed_count
         FROM catalog_offers o
         LEFT JOIN location_offers lo ON lo.catalog_offer_id = o.id
         GROUP BY o.id
         ORDER BY o.offer_name`
      )
    ]);
    res.json({ packages, discounts, offers });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

router.get("/package-form-options", canManageOffers, async (req, res) => {
  try {
    const [{ rows: categories }, { rows: companies }, { rows: internetTypes }] = await Promise.all([
      query(`SELECT DISTINCT BTRIM(package) AS value FROM locations
              WHERE active = TRUE AND NULLIF(BTRIM(package), '') IS NOT NULL ORDER BY value`),
      query(`SELECT DISTINCT BTRIM(company.value) AS value
               FROM catalog_packages CROSS JOIN LATERAL UNNEST(company_names) AS company(value)
              WHERE NULLIF(BTRIM(company.value), '') IS NOT NULL ORDER BY value`),
      query(`SELECT DISTINCT BTRIM(internet_type) AS value FROM catalog_packages
              WHERE NULLIF(BTRIM(internet_type), '') IS NOT NULL ORDER BY value`)
    ]);
    res.json({ categories: categories.map(row => row.value), companies: companies.map(row => row.value), internet_types: internetTypes.map(row => row.value) });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

router.get("/promotion-form-options", canManageOffers, async (req, res) => {
  try {
    const [{ rows: zoneTypes }, { rows: companies }, { rows: packages }] = await Promise.all([
      query(`SELECT DISTINCT BTRIM(package) AS value FROM locations
              WHERE NULLIF(BTRIM(package), '') IS NOT NULL ORDER BY value`),
      query(`SELECT DISTINCT BTRIM(company.value) AS value
               FROM catalog_packages CROSS JOIN LATERAL UNNEST(company_names) AS company(value)
              WHERE NULLIF(BTRIM(company.value), '') IS NOT NULL ORDER BY value`),
      query(`SELECT id, package_name, package_code, company_names FROM catalog_packages
              ORDER BY package_name`)
    ]);
    res.json({ zone_types: zoneTypes.map(row => row.value), companies: companies.map(row => row.value), packages });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

router.get("/package-locations", canManageOffers, async (req, res) => {
  let categories;
  try {
    categories = JSON.parse(String(req.query.categories || "[]"));
    if (!Array.isArray(categories)) throw new Error("Choose one or more location categories");
    categories = [...new Set(categories.map(value => String(value || "").trim()).filter(Boolean))];
    if (!categories.length || categories.length > 30) return res.status(400).json({ error: "Choose 1 to 30 location categories first" });
    const search = String(req.query.q || "").trim();
    const term = `%${search}%`;
    const values = [categories, search, term];
    const where = `WHERE active = TRUE AND package = ANY($1::text[])
      AND ($2 = '' OR building ILIKE $3 OR zone_name ILIKE $3 OR full_address ILIKE $3)`;
    const [{ rows: countRows }, { rows }] = await Promise.all([
      query(`SELECT COUNT(*)::int AS total FROM locations ${where}`, values),
      query(`SELECT id, building, zone_name, package AS location_category, full_address
               FROM locations ${where}
          ORDER BY LOWER(BTRIM(building)), LOWER(BTRIM(COALESCE(zone_name, ''))), id
              LIMIT 60`, values)
    ]);
    res.json({ rows, total: countRows[0].total });
  } catch (error) {
    res.status(400).json({ error: error.message });
  }
});

// Create new location separately (alehda location add karna).
// Pehle ye location catalog mein save hoti hai; baad mein Link modal se
// isay package/discount ke sath link karke Location Offer banaya jata hai.
const locationFieldLimits = [
  ["building", 255], ["area_name", 255], ["zone_name", 255], ["location_category", 50],
  ["ga_id", 100], ["area_type", 100], ["emirate", 100], ["zone_id", 50],
  ["cid", 100],
  ["full_address", 2000], ["country", 100], ["postal_code", 30],
  ["retail_4_regions", 255], ["retail_16_areas", 255],
  ["residential_units", 100], ["taawun_project_code", 100],
  ["taawun_project_name", 255], ["zone_type", 100], ["sub_zone", 255], ["pis_area", 255]
];

router.post("/locations", canManageOffers, async (req, res) => {
  try {
    const body = req.body || {};
    const text = (value) => String(value ?? "").trim();
    const combinedType = text(body.location_category || body.zone_type || body.area_type || body.package);
    const location = {
      building: text(body.building),
      area_name: text(body.area_name),
      zone_name: text(body.zone_name),
      location_category: combinedType,
      ga_id: text(body.ga_id),
      cid: text(body.cid),
      area_type: combinedType,
      emirate: text(body.emirate),
      zone_id: text(body.zone_id),
      full_address: text(body.full_address || body.address),
      country: text(body.country),
      postal_code: text(body.postal_code),
      retail_4_regions: text(body.retail_4_regions),
      retail_16_areas: text(body.retail_16_areas),
      residential_units: text(body.residential_units),
      taawun_project_code: text(body.taawun_project_code),
      taawun_project_name: text(body.taawun_project_name),
      zone_type: combinedType,
      sub_zone: text(body.sub_zone),
      pis_area: text(body.pis_area),
      latitude: body.latitude === "" || body.latitude == null ? null : Number(body.latitude),
      longitude: body.longitude === "" || body.longitude == null ? null : Number(body.longitude)
    };
    if (!location.building) {
      return res.status(400).json({ error: "Building name is required" });
    }
    for (const [field, maxLength] of locationFieldLimits) {
      if (location[field].length > maxLength) {
        return res.status(400).json({ error: `${field} exceeds ${maxLength} characters` });
      }
    }
    if ((location.latitude === null) !== (location.longitude === null)) {
      return res.status(400).json({ error: "Latitude and longitude must be provided together" });
    }
    if (location.latitude !== null && (
      !Number.isFinite(location.latitude) || location.latitude < -90 || location.latitude > 90 ||
      !Number.isFinite(location.longitude) || location.longitude < -180 || location.longitude > 180
    )) {
      return res.status(400).json({ error: "Valid latitude and longitude are required" });
    }

    const { rows: existing } = await query(
      `SELECT id FROM locations
        WHERE LOWER(BTRIM(COALESCE(building, ''))) = LOWER($1)
          AND LOWER(BTRIM(COALESCE(zone_name, ''))) = LOWER($2)
          AND LOWER(BTRIM(COALESCE(package, ''))) = LOWER($3)
        LIMIT 1`,
      [location.building, location.zone_name, location.location_category]
    );
    if (existing.length) {
      return res.status(409).json({
        error: `This location already exists (${[location.building, location.zone_name, location.location_category].filter(Boolean).join(" — ")}). Select it in Link instead of adding it again.`
      });
    }

    const { rows } = await query(
      `INSERT INTO locations (
         building, zone_name, package, ga_id, area_type, emirate, zone_id,
         area_name, cid,
         full_address, country, postal_code,
         retail_4_regions, retail_16_areas, residential_units,
         taawun_project_code, taawun_project_name, zone_type, sub_zone, pis_area,
         latitude, longitude, active
       ) VALUES (
         $1, NULLIF($2, ''), NULLIF($3, ''), NULLIF($4, ''), NULLIF($5, ''),
         NULLIF($6, ''), NULLIF($7, ''), $8, $9, $10,
         $11, $12, NULLIF($13, ''), NULLIF($14, ''),
         NULLIF($15, ''), NULLIF($16, ''), NULLIF($17, ''), NULLIF($18, ''), $19, $20, $21, $22, $23
       )
       RETURNING id, building, zone_name, package AS location_category, ga_id,
                 area_name, cid, area_type, emirate, zone_id, zone_type, sub_zone, retail_4_regions,
                 retail_16_areas, full_address, country, postal_code, latitude, longitude, active`,
      [
        location.building, location.zone_name, location.location_category,
        location.ga_id, location.area_type, location.emirate, location.zone_id,
        location.area_name, location.cid,
        location.full_address, location.country, location.postal_code,
        location.retail_4_regions, location.retail_16_areas, location.residential_units,
        location.taawun_project_code, location.taawun_project_name, location.zone_type,
        location.sub_zone, location.pis_area, location.latitude, location.longitude, body.active !== false
      ]
    );
    res.status(201).json(rows[0]);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

function normalizePackageStringList(value, label, maxEntries = 30) {
  const list = Array.isArray(value) ? value : (String(value || "").trim() ? String(value).split(/[;\n]/) : []);
  const normalized = [...new Set(list.map(item => String(item || "").trim()).filter(Boolean))];
  if (normalized.length > maxEntries || normalized.some(item => item.length > 255)) {
    throw new Error(`${label} has too many values or a value exceeds 255 characters`);
  }
  return normalized;
}

function sanitizePackageDescription(value) {
  return String(value || "")
    .slice(0, 20000)
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<(script|style|iframe|object|embed|svg|math)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, "")
    .replace(/<(script|style|iframe|object|embed|svg|math)\b[^>]*\/?>/gi, "")
    .replace(/<\/?([a-z][a-z0-9]*)\b[^>]*>/gi, (tag, name) => {
      const allowed = new Set(["p", "br", "strong", "b", "em", "i", "u", "ul", "ol", "li", "h2", "h3", "blockquote"]);
      if (!allowed.has(name.toLowerCase())) return "";
      return /^<\//.test(tag) ? `</${name.toLowerCase()}>` : `<${name.toLowerCase()}>`;
    });
}

async function syncPackageLocationLinks(client, packageId, categories, buildingMode, requestedLocationIds) {
  const categoryResult = await client.query(
    `SELECT DISTINCT BTRIM(package) AS category FROM locations
      WHERE active = TRUE AND package = ANY($1::text[])`, [categories]
  );
  const availableCategories = new Set(categoryResult.rows.map(row => row.category.toLowerCase()));
  if (categories.some(category => !availableCategories.has(category.toLowerCase()))) {
    throw new Error("A selected location category is no longer available. Refresh the form and choose again.");
  }

  let linkedCount = 0;
  if (buildingMode === "selected") {
    if (!requestedLocationIds.length || requestedLocationIds.some(id => !uuidPattern.test(id))) {
      throw new Error("Select at least one valid building from the selected zones.");
    }
    const selected = await client.query(
      `SELECT id FROM locations WHERE active = TRUE AND package = ANY($1::text[]) AND id = ANY($2::uuid[])`,
      [categories, requestedLocationIds]
    );
    if (selected.rows.length !== requestedLocationIds.length) {
      throw new Error("One or more selected buildings do not belong to the selected zones. Choose the buildings again.");
    }
    await client.query("DELETE FROM location_packages WHERE package_id = $1", [packageId]);
    await client.query(
      `INSERT INTO location_packages (location_id, package_id)
       SELECT id, $1 FROM locations WHERE id = ANY($2::uuid[]) ON CONFLICT DO NOTHING`,
      [packageId, requestedLocationIds]
    );
    linkedCount = selected.rows.length;
  } else if (buildingMode === "all") {
    const count = await client.query(
      `SELECT COUNT(*)::int AS total FROM locations WHERE active = TRUE AND package = ANY($1::text[])`, [categories]
    );
    linkedCount = count.rows[0].total;
    if (!linkedCount) throw new Error("There are no active buildings in the selected zones yet.");
    // All-buildings packages are represented by their category list. Avoid
    // materializing one join row per building for large location sets.
  } else {
    throw new Error("Choose whether the package applies to all buildings or selected buildings.");
  }
  return linkedCount;
}

// Create a catalog package and link it to all or selected buildings in its saved zones.
router.post("/packages", canManageOffers, async (req, res) => {
  let client;
  try {
    const body = req.body || {};
    const packageName = String(body.package_name || "").trim();
    const packageCode = String(body.package_code || "").trim();
    const descriptionInput = String(body.description || "");
    const description = sanitizePackageDescription(descriptionInput);
    let categories, companies;
    try {
      categories = normalizePackageStringList(body.zone_categories, "Location categories");
      companies = normalizePackageStringList(body.company_names, "Company names", 30);
    } catch (error) { return res.status(400).json({ error: error.message }); }
    const internetType = String(body.internet_type || "").trim();
    const buildingMode = String(body.building_mode || "all").trim();
    const locationIds = [...new Set((Array.isArray(body.location_ids) ? body.location_ids : []).map(id => String(id || "").trim()).filter(Boolean))];
    if (!packageName) {
      return res.status(400).json({ error: "Package name is required" });
    }
    if (packageName.length > 255 || packageCode.length > 100 || descriptionInput.length > 20000 || internetType.length > 100) {
      return res.status(400).json({ error: "Package name, code or description exceeds its maximum allowed length" });
    }
    if (!categories.length) {
      return res.status(400).json({ error: "Select at least one location category" });
    }
    let price = null;
    if (body.price === undefined || body.price === "" || body.price === null) {
      return res.status(400).json({ error: "Package price is required" });
    } else {
      price = Number(body.price);
      if (!Number.isFinite(price) || price < 0 || price > 99999999.99) {
        return res.status(400).json({ error: "Price must be between 0 and 99999999.99" });
      }
    }
    const { rows: existing } = await query(
      `SELECT id, package_name, package_code FROM catalog_packages
        WHERE (LOWER(BTRIM(package_code)) = LOWER($1) AND $1 <> '')
           OR (LOWER(BTRIM(package_name)) = LOWER($2)
               AND ($1 = '' AND COALESCE(BTRIM(package_code), '') = ''))
        LIMIT 1`,
      [packageCode, packageName]
    );
    if (existing.length) {
      return res.status(409).json({
        error: `This package already exists (${existing[0].package_name}${existing[0].package_code ? ` / ${existing[0].package_code}` : ""}). Select it in Link instead of adding it again.`
      });
    }
    try {
      client = await getClient();
      await client.query("BEGIN");
      const { rows } = await client.query(
        `INSERT INTO catalog_packages
           (package_code, package_name, description, price, active, zone_categories, company_names, internet_type, building_mode)
         VALUES (NULLIF($1, ''), $2, $3, $4, $5, $6, $7, $8, $9)
         RETURNING *`,
        [packageCode, packageName, description, price, body.active !== false, categories, companies, internetType, buildingMode]
      );
      const linkedCount = await syncPackageLocationLinks(client, rows[0].id, categories, buildingMode, locationIds);
      await client.query("COMMIT");
      res.status(201).json({ ...rows[0], assigned_building_count: linkedCount });
    } catch (error) {
      if (client) await client.query("ROLLBACK");
      if (error.code === "23505") {
        return res.status(409).json({ error: "A package with this code already exists" });
      }
      res.status(error.code ? 500 : 400).json({ error: error.message });
    } finally {
      if (client) client.release();
    }
  } catch (error) {
    if (error.code === "23505") {
      return res.status(409).json({ error: "A package with this code already exists" });
    }
    res.status(error.code ? 500 : 400).json({ error: error.message });
  }
});

// Create discount separately (alehda catalog discount add karna).
router.post("/discounts", canManageOffers, async (req, res) => {
  try {
    const body = req.body || {};
    const discountName = String(body.discount_name || "").trim();
    const discountCode = String(body.discount_code || "").trim();
    const discountDetails = String(body.discount_details || "").trim();
    if (!discountName) {
      return res.status(400).json({ error: "Discount name is required" });
    }
    if (discountName.length > 255 || discountCode.length > 100 || discountDetails.length > 255) {
      return res.status(400).json({ error: "Discount name, code or details exceeds its maximum allowed length" });
    }
    let validFrom = null;
    let validTo = null;
    try {
      validFrom = parseDate(body.valid_from, 1, "valid_from");
      validTo = parseDate(body.valid_to, 1, "valid_to");
    } catch (parseError) {
      return res.status(400).json({ error: parseError.message.replace(/^Row 1: /, "") });
    }
    if (validFrom && validTo && validTo < validFrom) {
      return res.status(400).json({ error: "valid_to cannot be before valid_from" });
    }
    // Optional: discount ko kisi saved location + package se jodein taake
    // feed All Feeds table mein dikhe (location -> package -> discount).
    const locationId = String(body.location_id || "").trim();
    const packageId = String(body.package_id || "").trim();
    if ((locationId && !uuidPattern.test(locationId)) || (packageId && !uuidPattern.test(packageId))) {
      return res.status(400).json({ error: "Invalid location or package selected" });
    }
    const { rows: existing } = await query(
      `SELECT id, discount_name, discount_code FROM catalog_discounts
        WHERE (LOWER(BTRIM(discount_code)) = LOWER($1) AND $1 <> '')
           OR (LOWER(BTRIM(discount_name)) = LOWER($2)
               AND ($1 = '' AND COALESCE(BTRIM(discount_code), '') = ''))
        LIMIT 1`,
      [discountCode, discountName]
    );
    if (existing.length) {
      return res.status(409).json({
        error: `This discount already exists (${existing[0].discount_name}${existing[0].discount_code ? ` / ${existing[0].discount_code}` : ""}). Select it in Link instead of adding it again.`
      });
    }
    let client;
    try {
      client = await getClient();
      await client.query("BEGIN");
      if (locationId) {
        const { rows: locRows } = await client.query("SELECT id FROM locations WHERE id = $1", [locationId]);
        if (!locRows.length) {
          await client.query("ROLLBACK");
          return res.status(404).json({ error: "Selected location not found" });
        }
      }
      if (packageId) {
        const { rows: pkgRows } = await client.query("SELECT id FROM catalog_packages WHERE id = $1", [packageId]);
        if (!pkgRows.length) {
          await client.query("ROLLBACK");
          return res.status(404).json({ error: "Selected package not found" });
        }
      }
      const { rows } = await client.query(
        `INSERT INTO catalog_discounts (discount_code, discount_name, discount_details, valid_from, valid_to, active, package_id)
         VALUES (NULLIF($1, ''), $2, $3, $4, $5, $6, NULLIF($7, '')::uuid)
         RETURNING *`,
        [discountCode, discountName, discountDetails, validFrom, validTo, body.active !== false, packageId]
      );
      const created = rows[0];
      if (packageId) {
        await client.query(
          "INSERT INTO package_discount_links (package_id, discount_id) VALUES ($1, $2) ON CONFLICT DO NOTHING",
          [packageId, created.id]
        );
      }
      if (locationId && packageId) {
        await client.query(
          "INSERT INTO location_packages (location_id, package_id) VALUES ($1, $2) ON CONFLICT DO NOTHING",
          [locationId, packageId]
        );
        await client.query(
          "INSERT INTO location_package_discounts (location_id, package_id, discount_id) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING",
          [locationId, packageId, created.id]
        );
      }
      await client.query("COMMIT");
      res.status(201).json({ ...created, location_id: locationId || null });
    } catch (error) {
      if (client) await client.query("ROLLBACK");
      if (error.code === "23505") {
        return res.status(409).json({ error: "A discount with this code already exists" });
      }
      res.status(500).json({ error: error.message });
    } finally {
      if (client) client.release();
    }
  } catch (error) {
    if (error.code === "23505") {
      return res.status(409).json({ error: "A discount with this code already exists" });
    }
    res.status(500).json({ error: error.message });
  }
});

async function validatePromotionFields(zoneType, companyName, packageId) {
  if (zoneType) {
    const { rows } = await query("SELECT 1 FROM locations WHERE BTRIM(package) = $1 LIMIT 1", [zoneType]);
    if (!rows.length) throw new Error("Choose a zone type from saved locations.");
  }
  if (companyName) {
    const { rows } = await query(
      `SELECT 1 FROM catalog_packages CROSS JOIN LATERAL UNNEST(company_names) AS company(value)
        WHERE BTRIM(company.value) = $1 LIMIT 1`, [companyName]
    );
    if (!rows.length) throw new Error("Choose a company name from saved packages.");
  }
  if (packageId) {
    if (!uuidPattern.test(packageId)) throw new Error("Choose a valid package.");
    const { rows } = await query("SELECT company_names FROM catalog_packages WHERE id = $1", [packageId]);
    if (!rows.length) throw new Error("Choose a package from the saved packages.");
    if (companyName && !(rows[0].company_names || []).includes(companyName)) {
      throw new Error("Choose a package that belongs to the selected company.");
    }
  }
}

router.post("/catalog-offers", canManageOffers, async (req, res) => {
  const body = req.body || {};
  const offerName = String(body.offer_name || "").trim();
  const offerCode = String(body.offer_code || "").trim();
  const description = sanitizePackageDescription(body.description || "");
  const zoneType = String(body.zone_type || "").trim();
  const companyName = String(body.company_name || "").trim();
  const packageId = String(body.package_id || "").trim();
  if (!offerName) return res.status(400).json({ error: "Offer name is required" });
  if (offerName.length > 255 || offerCode.length > 100 || description.length > 20000 || zoneType.length > 255 || companyName.length > 255) {
    return res.status(400).json({ error: "Offer name, code or description exceeds its maximum allowed length" });
  }
  try { await validatePromotionFields(zoneType, companyName, packageId); }
  catch (error) { return res.status(400).json({ error: error.message }); }
  let validFrom;
  let validTo;
  try {
    validFrom = parseDate(body.valid_from, 1, "valid_from");
    validTo = parseDate(body.valid_to, 1, "valid_to");
  } catch (error) {
    return res.status(400).json({ error: error.message.replace(/^Row 1: /, "") });
  }
  if (validFrom && validTo && validTo < validFrom) {
    return res.status(400).json({ error: "valid_to cannot be before valid_from" });
  }
  try {
    const { rows: existing } = await query(
      `SELECT id, offer_name, offer_code FROM catalog_offers
        WHERE (LOWER(BTRIM(offer_code)) = LOWER($1) AND $1 <> '')
           OR (LOWER(BTRIM(offer_name)) = LOWER($2)
               AND ($1 = '' AND COALESCE(BTRIM(offer_code), '') = ''))
        LIMIT 1`,
      [offerCode, offerName]
    );
    if (existing.length) return res.status(409).json({ error: `This offer already exists (${existing[0].offer_name}).` });
    const { rows } = await query(
      `INSERT INTO catalog_offers (offer_code, offer_name, description, valid_from, valid_to, active, zone_type, company_name, package_id)
       VALUES (NULLIF($1, ''), $2, $3, $4, $5, $6, $7, $8, NULLIF($9, '')::uuid) RETURNING *`,
      [offerCode, offerName, description, validFrom, validTo, body.active !== false, zoneType, companyName, packageId]
    );
    res.status(201).json(rows[0]);
  } catch (error) {
    if (error.code === "23505") return res.status(409).json({ error: "An offer with this code already exists" });
    res.status(500).json({ error: error.message });
  }
});

// Link location + package + discount together to create ONE Location Offer.
// Location + Package (required) + Discount (optional) mil kar location_offers
// ki ek active offer banate hain — agents ko yehi offer serviceability mein dikhti hai.
// Poora link ek transaction mein hota hai: agar koi hissa fail ho to kuch save nahi hota.
router.post("/link", canManageOffers, async (req, res) => {
  const body = req.body || {};
  const locationId = String(body.location_id || "").trim();
  const packageId = String(body.package_id || "").trim();
  const catalogOfferId = String(body.catalog_offer_id || "").trim();
  const discountId = String(body.discount_id || "").trim();
  const offerNameOverride = String(body.offer_name || "").trim();
  const descriptionOverride = String(body.description || "").trim();

  if (!locationId || !uuidPattern.test(locationId)) {
    return res.status(400).json({ error: "Location is required — search and select a saved location first" });
  }
  if (packageId && !uuidPattern.test(packageId)) {
    return res.status(400).json({ error: "Invalid package selected" });
  }
  if (catalogOfferId && !uuidPattern.test(catalogOfferId)) {
    return res.status(400).json({ error: "Invalid offer selected" });
  }
  if (!packageId && !catalogOfferId && !offerNameOverride) {
    return res.status(400).json({ error: "Package is required — select a saved package (or add one first)" });
  }
  if (discountId && !uuidPattern.test(discountId)) {
    return res.status(400).json({ error: "Invalid discount selected" });
  }
  if (offerNameOverride.length > 255 || descriptionOverride.length > 5000) {
    return res.status(400).json({ error: "Offer name or description exceeds its maximum allowed length" });
  }

  let priceOverride = null;
  if (body.price !== undefined && body.price !== "" && body.price !== null) {
    priceOverride = Number(body.price);
    if (!Number.isFinite(priceOverride) || priceOverride < 0 || priceOverride > 99999999.99) {
      return res.status(400).json({ error: "Price must be between 0 and 99999999.99" });
    }
  }
  let validFromOverride = null;
  let validToOverride = null;
  try {
    validFromOverride = parseDate(body.valid_from, 1, "valid_from");
    validToOverride = parseDate(body.valid_to, 1, "valid_to");
  } catch (parseError) {
    return res.status(400).json({ error: parseError.message.replace(/^Row 1: /, "") });
  }

  let client;
  try {
    client = await getClient();
    await client.query("BEGIN");

    const locRes = await client.query(
      "SELECT id, building, zone_name, package AS location_category FROM locations WHERE id = $1",
      [locationId]
    );
    if (!locRes.rows.length) {
      await client.query("ROLLBACK");
      return res.status(404).json({ error: "Selected location not found. Add the location first, then link it." });
    }
    const loc = locRes.rows[0];

    let pkg = null;
    if (packageId) {
      const pkgRes = await client.query(
        "SELECT id, package_name, price, description FROM catalog_packages WHERE id = $1",
        [packageId]
      );
      if (!pkgRes.rows.length) {
        await client.query("ROLLBACK");
        return res.status(404).json({ error: "Selected package not found. Add the package first, then link it." });
      }
      pkg = pkgRes.rows[0];
    }

    let disc = null;
    if (discountId) {
      const discRes = await client.query(
        "SELECT id, discount_name, discount_details, valid_from, valid_to FROM catalog_discounts WHERE id = $1",
        [discountId]
      );
      if (!discRes.rows.length) {
        await client.query("ROLLBACK");
        return res.status(404).json({ error: "Selected discount not found. Add the discount first, then link it." });
      }
      disc = discRes.rows[0];
    }

    let catalogOffer = null;
    if (catalogOfferId) {
      const offerRes = await client.query(
        "SELECT id, offer_name, description, valid_from, valid_to FROM catalog_offers WHERE id = $1 AND active = true",
        [catalogOfferId]
      );
      if (!offerRes.rows.length) {
        await client.query("ROLLBACK");
        return res.status(404).json({ error: "Selected offer not found or inactive. Add or activate it first." });
      }
      catalogOffer = offerRes.rows[0];
    }

    const finalOfferName = offerNameOverride || catalogOffer?.offer_name || pkg?.package_name || "";
    if (!finalOfferName) {
      await client.query("ROLLBACK");
      return res.status(400).json({ error: "Package is required — select a saved package (or add one first)" });
    }
    const finalPrice = priceOverride !== null ? priceOverride : (pkg?.price ?? null);
    const finalDescription = descriptionOverride || catalogOffer?.description || pkg?.description || "";
    const finalValidFrom = validFromOverride || dateOnlyString(catalogOffer?.valid_from) || dateOnlyString(disc?.valid_from);
    const finalValidTo = validToOverride || dateOnlyString(catalogOffer?.valid_to) || dateOnlyString(disc?.valid_to);
    if (finalValidFrom && finalValidTo && finalValidTo < finalValidFrom) {
      await client.query("ROLLBACK");
      return res.status(400).json({ error: "valid_to cannot be before valid_from" });
    }
    const discountDetails = disc
      ? disc.discount_name + (String(disc.discount_details || "").trim() ? `: ${String(disc.discount_details).trim()}` : "")
      : String(body.discount_details || "").trim();
    if (discountDetails.length > 255) {
      await client.query("ROLLBACK");
      return res.status(400).json({ error: "Discount details exceed 255 characters" });
    }

    const locationKey = makeLocationKey(loc.building, loc.zone_name, loc.location_category);
    const { rows: duplicate } = await client.query(
      `SELECT id FROM location_offers
        WHERE location_key = $1 AND LOWER(offer_name) = LOWER($2) LIMIT 1`,
      [locationKey, finalOfferName]
    );
    if (duplicate.length) {
      await client.query("ROLLBACK");
      return res.status(409).json({
        error: `This Location Offer already exists (${finalOfferName} linked with ${[loc.building, loc.zone_name].filter(Boolean).join(" — ")}).`
      });
    }

    const { rows } = await client.query(
      `INSERT INTO location_offers (
         location_key, building, zone_name, location_category, offer_name,
         description, price, discount_details, valid_from, valid_to, active, created_by, location_id, package_id, catalog_offer_id
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, true, $11, $12, $13, $14)
       RETURNING *`,
      [
        locationKey, loc.building, loc.zone_name || "", loc.location_category || "",
        finalOfferName, finalDescription, finalPrice, discountDetails,
        finalValidFrom, finalValidTo, req.user.id, locationId, packageId || null, catalogOfferId || null
      ]
    );
    const createdOffer = rows[0];

    if (discountId) {
      await client.query(
        "INSERT INTO location_offer_discounts (offer_id, discount_id) VALUES ($1, $2) ON CONFLICT DO NOTHING",
        [createdOffer.id, discountId]
      );
    }
    if (packageId && discountId) {
      await client.query(
        "INSERT INTO package_discount_links (package_id, discount_id) VALUES ($1, $2) ON CONFLICT DO NOTHING",
        [packageId, discountId]
      );
    }

    // Normalized availability links (location + package [+ discount]):
    // is area/zone mein ye package available hai, aur is par ye discount hai.
    if (packageId) {
      await client.query(
        "INSERT INTO location_packages (location_id, package_id) VALUES ($1, $2) ON CONFLICT DO NOTHING",
        [locationId, packageId]
      );
    }
    if (packageId && discountId) {
      await client.query(
        "INSERT INTO location_package_discounts (location_id, package_id, discount_id) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING",
        [locationId, packageId, discountId]
      );
    }

    await client.query("COMMIT");
    res.status(201).json({
      ...createdOffer,
      package_name: pkg?.package_name || null,
      catalog_offer_name: catalogOffer?.offer_name || null,
      discount_name: disc?.discount_name || null
    });
  } catch (error) {
    if (client) await client.query("ROLLBACK");
    if (error.code === "23505") {
      return res.status(409).json({ error: "This Location Offer already exists for the selected location" });
    }
    res.status(error.code ? 500 : 400).json({ error: error.message });
  } finally {
    if (client) client.release();
  }
});

router.put("/locations/:id", canManageOffers, async (req, res) => {
  if (!uuidPattern.test(req.params.id)) return res.status(400).json({ error: "Invalid location id" });
  const body = req.body || {};
  const values = {
    building: String(body.building || "").trim(), area_name: String(body.area_name || "").trim(),
    zone_name: String(body.zone_name || "").trim(), category: String(body.location_category || body.package || body.zone_type || body.area_type || "").trim(),
    ga_id: String(body.ga_id || "").trim(), cid: String(body.cid || "").trim(),
    area_type: String(body.location_category || body.package || body.zone_type || body.area_type || "").trim(), emirate: String(body.emirate || "").trim(),
    zone_id: String(body.zone_id || "").trim(), zone_type: String(body.location_category || body.package || body.zone_type || body.area_type || "").trim(),
    sub_zone: String(body.sub_zone || "").trim(), full_address: String(body.full_address || "").trim(),
    country: String(body.country || "").trim(), postal_code: String(body.postal_code || "").trim(),
    retail_4_regions: String(body.retail_4_regions || "").trim(), retail_16_areas: String(body.retail_16_areas || "").trim()
  };
  if (!values.building) return res.status(400).json({ error: "Location name is required" });
  for (const [field, maxLength] of locationFieldLimits) {
    if (values[field] !== undefined && values[field].length > maxLength) return res.status(400).json({ error: `${field} exceeds ${maxLength} characters` });
  }
  const latitude = body.latitude === "" || body.latitude == null ? null : Number(body.latitude);
  const longitude = body.longitude === "" || body.longitude == null ? null : Number(body.longitude);
  if ((latitude === null) !== (longitude === null) || (latitude !== null && (!Number.isFinite(latitude) || latitude < -90 || latitude > 90 || !Number.isFinite(longitude) || longitude < -180 || longitude > 180))) {
    return res.status(400).json({ error: "Enter valid latitude and longitude together" });
  }
  try {
    const { rows } = await query(
      `UPDATE locations SET building=$1, area_name=NULLIF($2,''), zone_name=NULLIF($3,''), package=NULLIF($4,''),
         ga_id=NULLIF($5,''), cid=NULLIF($6,''), area_type=NULLIF($7,''), emirate=NULLIF($8,''), zone_id=NULLIF($9,''),
         zone_type=NULLIF($10,''), sub_zone=NULLIF($11,''), full_address=NULLIF($12,''), country=NULLIF($13,''),
         postal_code=NULLIF($14,''), retail_4_regions=NULLIF($15,''), retail_16_areas=NULLIF($16,''),
         latitude=$17, longitude=$18, active=$19
       WHERE id=$20
       RETURNING id, building, zone_name, package AS location_category, ga_id, area_type,
         area_name, cid, emirate, zone_id, zone_type, sub_zone, full_address, country, postal_code,
         retail_4_regions, retail_16_areas, latitude, longitude, active`,
      [values.building, values.area_name, values.zone_name, values.category, values.ga_id, values.cid,
        values.area_type, values.emirate, values.zone_id, values.zone_type, values.sub_zone, values.full_address,
        values.country, values.postal_code, values.retail_4_regions, values.retail_16_areas,
        latitude, longitude, body.active !== false, req.params.id]
    );
    if (!rows.length) return res.status(404).json({ error: "Location not found" });
    res.json(rows[0]);
  } catch (error) {
    res.status(error.code === "23505" ? 409 : 500).json({ error: error.code === "23505" ? "A matching location already exists" : error.message });
  }
});

router.put("/packages/:id", canManageOffers, async (req, res) => {
  if (!uuidPattern.test(req.params.id)) return res.status(400).json({ error: "Invalid package id" });
  const body = req.body || {};
  const name = String(body.package_name || "").trim();
  const code = String(body.package_code || "").trim();
  const descriptionInput = String(body.description || "");
  const description = sanitizePackageDescription(descriptionInput);
  let categories, companies;
  try {
    categories = normalizePackageStringList(body.zone_categories, "Location categories");
    companies = normalizePackageStringList(body.company_names, "Company names", 30);
  } catch (error) { return res.status(400).json({ error: error.message }); }
  const internetType = String(body.internet_type || "").trim();
  const buildingMode = String(body.building_mode || "all").trim();
  const locationIds = [...new Set((Array.isArray(body.location_ids) ? body.location_ids : []).map(id => String(id || "").trim()).filter(Boolean))];
  const price = body.price === "" || body.price == null ? null : Number(body.price);
  if (!name) return res.status(400).json({ error: "Package name is required" });
  if (name.length > 255 || code.length > 100 || descriptionInput.length > 20000 || internetType.length > 100) {
    return res.status(400).json({ error: "Package name, code, description or internet type exceeds its maximum allowed length" });
  }
  if (!categories.length) return res.status(400).json({ error: "Select at least one location category" });
  if (price === null || !Number.isFinite(price) || price < 0 || price > 99999999.99) return res.status(400).json({ error: "Enter a valid package price" });
  let client;
  try {
    client = await getClient();
    await client.query("BEGIN");
    const { rows: currentPackage } = await client.query(
      "SELECT building_mode FROM catalog_packages WHERE id = $1 FOR UPDATE", [req.params.id]
    );
    if (!currentPackage.length) {
      await client.query("ROLLBACK");
      return res.status(404).json({ error: "Package not found" });
    }
    if (currentPackage[0].building_mode === "selected" && buildingMode === "all") {
      await client.query("DELETE FROM location_packages WHERE package_id = $1", [req.params.id]);
    }
    const { rows } = await client.query(
      `UPDATE catalog_packages SET package_name=$1, package_code=NULLIF($2,''), description=$3,
         price=$4, active=$5, zone_categories=$6, company_names=$7, internet_type=$8,
         building_mode=$9, updated_at=CURRENT_TIMESTAMP WHERE id=$10 RETURNING *`,
      [name, code, description, price, body.active !== false, categories, companies, internetType, buildingMode, req.params.id]
    );
    if (!rows.length) {
      await client.query("ROLLBACK");
      return res.status(404).json({ error: "Package not found" });
    }
    const assignedCount = await syncPackageLocationLinks(client, req.params.id, categories, buildingMode, locationIds);
    await client.query("COMMIT");
    res.json({ ...rows[0], assigned_building_count: assignedCount });
  } catch (error) {
    if (client) await client.query("ROLLBACK");
    res.status(error.code === "23505" ? 409 : error.code ? 500 : 400).json({ error: error.code === "23505" ? "Package code already exists" : error.message });
  } finally {
    if (client) client.release();
  }
});

router.put("/discounts/:id", canManageOffers, async (req, res) => {
  if (!uuidPattern.test(req.params.id)) return res.status(400).json({ error: "Invalid discount id" });
  const body = req.body || {};
  const name = String(body.discount_name || "").trim();
  const code = String(body.discount_code || "").trim();
  const details = sanitizePackageDescription(body.discount_details || "");
  const zoneType = String(body.zone_type || "").trim();
  const companyName = String(body.company_name || "").trim();
  const packageId = String(body.package_id || "").trim();
  if (!name || details.length > 20000 || zoneType.length > 255 || companyName.length > 255) return res.status(400).json({ error: "Offer name, description, zone type or company name exceeds its allowed length" });
  try { await validatePromotionFields(zoneType, companyName, packageId); }
  catch (error) { return res.status(400).json({ error: error.message }); }
  let fromDate, toDate;
  try { fromDate = parseDate(body.valid_from, 1, "valid_from"); toDate = parseDate(body.valid_to, 1, "valid_to"); }
  catch (error) { return res.status(400).json({ error: error.message.replace(/^Row 1: /, "") }); }
  if (fromDate && toDate && toDate < fromDate) return res.status(400).json({ error: "valid_to cannot be before valid_from" });
  try {
    const { rows } = await query(
      `UPDATE catalog_discounts SET discount_name=$1, discount_code=NULLIF($2,''), discount_details=$3,
         valid_from=$4, valid_to=$5, active=$6, zone_type=$7, company_name=$8,
         package_id=NULLIF($9,'')::uuid, updated_at=CURRENT_TIMESTAMP WHERE id=$10 RETURNING *`,
      [name, code, details, fromDate, toDate, body.active !== false, zoneType, companyName, packageId, req.params.id]
    );
    if (!rows.length) return res.status(404).json({ error: "Discount not found" });
    res.json(rows[0]);
  } catch (error) {
    res.status(error.code === "23505" ? 409 : 500).json({ error: error.code === "23505" ? "Discount code already exists" : error.message });
  }
});

router.put("/catalog-offers/:id", canManageOffers, async (req, res) => {
  if (!uuidPattern.test(req.params.id)) return res.status(400).json({ error: "Invalid offer id" });
  const body = req.body || {};
  const name = String(body.offer_name || "").trim();
  const code = String(body.offer_code || "").trim();
  const description = sanitizePackageDescription(body.description || "");
  const zoneType = String(body.zone_type || "").trim();
  const companyName = String(body.company_name || "").trim();
  const packageId = String(body.package_id || "").trim();
  if (!name) return res.status(400).json({ error: "Offer name is required" });
  if (description.length > 20000 || zoneType.length > 255 || companyName.length > 255) return res.status(400).json({ error: "Offer description, zone type or company name exceeds its allowed length" });
  try { await validatePromotionFields(zoneType, companyName, packageId); }
  catch (error) { return res.status(400).json({ error: error.message }); }
  let fromDate, toDate;
  try { fromDate = parseDate(body.valid_from, 1, "valid_from"); toDate = parseDate(body.valid_to, 1, "valid_to"); }
  catch (error) { return res.status(400).json({ error: error.message.replace(/^Row 1: /, "") }); }
  if (fromDate && toDate && toDate < fromDate) return res.status(400).json({ error: "valid_to cannot be before valid_from" });
  try {
    const { rows } = await query(
      `UPDATE catalog_offers SET offer_name=$1, offer_code=NULLIF($2,''), description=$3,
         valid_from=$4, valid_to=$5, active=$6, zone_type=$7, company_name=$8,
         package_id=NULLIF($9,'')::uuid, updated_at=CURRENT_TIMESTAMP WHERE id=$10 RETURNING *`,
      [name, code, description, fromDate, toDate, body.active !== false, zoneType, companyName, packageId, req.params.id]
    );
    if (!rows.length) return res.status(404).json({ error: "Offer not found" });
    res.json(rows[0]);
  } catch (error) {
    res.status(error.code === "23505" ? 409 : 500).json({ error: error.code === "23505" ? "Offer code already exists" : error.message });
  }
});

// Delete separately-added catalog records. Agar record kisi Location Offer
// ke sath link hai to pehle wo offer delete karna hoga — guard 409 deta hai.
router.delete("/catalog-offers/:id", canDeleteOffers, async (req, res) => {
  if (!uuidPattern.test(req.params.id)) return res.status(400).json({ error: "Invalid offer id" });
  try {
    const { rows } = await query(
      "SELECT COUNT(*)::int AS feed_count FROM location_offers WHERE catalog_offer_id = $1",
      [req.params.id]
    );
    if (rows[0].feed_count > 0) {
      return res.status(409).json({ error: `This offer is linked with ${rows[0].feed_count} feed(s). Delete those feeds first.` });
    }
    const { rowCount } = await query("DELETE FROM catalog_offers WHERE id = $1", [req.params.id]);
    if (!rowCount) return res.status(404).json({ error: "Offer not found" });
    res.json({ success: true });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

router.post("/packages/bulk-delete", canDeleteOffers, async (req, res) => {
  const ids = [...new Set((Array.isArray(req.body?.ids) ? req.body.ids : []).map(id => String(id || "").trim()).filter(Boolean))];
  if (!ids.length || ids.length > 500 || ids.some(id => !uuidPattern.test(id))) {
    return res.status(400).json({ error: "Select between 1 and 500 valid packages" });
  }
  let client;
  try {
    client = await getClient();
    await client.query("BEGIN");
    const { rows: packages } = await client.query(
      "SELECT id, package_name FROM catalog_packages WHERE id = ANY($1::uuid[]) FOR UPDATE", [ids]
    );
    const foundIds = packages.map(row => row.id);
    const { rows: linked } = await client.query(
      `SELECT package_id, COUNT(*)::int AS feed_count FROM location_offers
        WHERE package_id = ANY($1::uuid[]) GROUP BY package_id`, [foundIds]
    );
    const linkedCounts = new Map(linked.map(row => [row.package_id, row.feed_count]));
    const deletableIds = foundIds.filter(id => !linkedCounts.get(id));
    let deleted = [];
    if (deletableIds.length) {
      const result = await client.query(
        "DELETE FROM catalog_packages WHERE id = ANY($1::uuid[]) RETURNING id", [deletableIds]
      );
      deleted = result.rows.map(row => row.id);
    }
    const skipped = packages.filter(row => linkedCounts.has(row.id)).map(row => ({
      id: row.id, package_name: row.package_name, feed_count: linkedCounts.get(row.id)
    }));
    await client.query("COMMIT");
    res.json({ deleted, skipped });
  } catch (error) {
    if (client) await client.query("ROLLBACK");
    res.status(500).json({ error: error.message });
  } finally {
    if (client) client.release();
  }
});

router.delete("/packages/:id", canDeleteOffers, async (req, res) => {
  if (!uuidPattern.test(req.params.id)) return res.status(400).json({ error: "Invalid package id" });
  try {
    const { rows } = await query(
      `SELECT COUNT(*)::int AS offer_count
         FROM location_offers WHERE package_id = $1`,
      [req.params.id]
    );
    if (rows[0].offer_count > 0) {
      return res.status(409).json({
        error: `This package is linked with ${rows[0].offer_count} location offer(s). Delete those offers first, then delete the package.`
      });
    }
    const { rowCount } = await query("DELETE FROM catalog_packages WHERE id = $1", [req.params.id]);
    if (!rowCount) return res.status(404).json({ error: "Package not found" });
    res.json({ success: true });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

router.delete("/discounts/:id", canDeleteOffers, async (req, res) => {
  if (!uuidPattern.test(req.params.id)) return res.status(400).json({ error: "Invalid discount id" });
  try {
    const { rows } = await query(
      `SELECT COUNT(*)::int AS offer_count
         FROM location_offer_discounts WHERE discount_id = $1`,
      [req.params.id]
    );
    if (rows[0].offer_count > 0) {
      return res.status(409).json({
        error: `This discount is linked with ${rows[0].offer_count} location offer(s). Delete those offers first, then delete the discount.`
      });
    }
    const { rowCount } = await query("DELETE FROM catalog_discounts WHERE id = $1", [req.params.id]);
    if (!rowCount) return res.status(404).json({ error: "Discount not found" });
    res.json({ success: true });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

router.delete("/locations/:id", canDeleteOffers, async (req, res) => {
  if (!uuidPattern.test(req.params.id)) return res.status(400).json({ error: "Invalid location id" });
  try {
    const { rows } = await query(
      `SELECT (SELECT COUNT(*)::int FROM location_offers WHERE location_id = $1)
              + (SELECT COUNT(*)::int FROM location_packages WHERE location_id = $1) AS link_count`,
      [req.params.id]
    );
    if (rows[0].link_count > 0) {
      return res.status(409).json({
        error: `This location is linked with ${rows[0].link_count} offer/package link(s). Delete those offers/packages first, then delete the location.`
      });
    }
    const { rowCount } = await query("DELETE FROM locations WHERE id = $1", [req.params.id]);
    if (!rowCount) return res.status(404).json({ error: "Location not found" });
    res.json({ success: true });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});
router.post("/locations/bulk-delete", canDeleteOffers, async (req, res) => {
  const ids = Array.isArray(req.body?.ids) ? [...new Set(req.body.ids.map(String))] : [];
  if (!ids.length || ids.length > 500 || ids.some(id => !uuidPattern.test(id))) {
    return res.status(400).json({ error: "Select between 1 and 500 valid locations" });
  }
  const deleted = [];
  const failed = [];
  for (const id of ids) {
    try {
      const { rows } = await query(
        `SELECT (SELECT COUNT(*)::int FROM location_offers WHERE location_id = $1)
                + (SELECT COUNT(*)::int FROM location_packages WHERE location_id = $1) AS link_count`, [id]
      );
      if (rows[0].link_count > 0) {
        failed.push({ id, error: `Linked with ${rows[0].link_count} offer/package record(s)` });
        continue;
      }
      const result = await query("DELETE FROM locations WHERE id = $1", [id]);
      if (result.rowCount) deleted.push(id);
      else failed.push({ id, error: "Location not found" });
    } catch (error) { failed.push({ id, error: error.message }); }
  }
  res.json({ deleted, failed });
});

router.get("/manage", canManageOffers, async (req, res) => {
  const building = String(req.query.building || "").trim();
  const zoneName = String(req.query.zone_name || "").trim();
  const category = String(req.query.location_category || "").trim();
  if (!building) {
    return res.status(400).json({ error: "Building is required" });
  }
  try {
    const locationKey = makeLocationKey(building, zoneName, category);
    const zoneKey = makeLocationKey("", zoneName, category);
    const { rows } = await query(
      `SELECT id, offer_name, description, price, discount_details, valid_from, valid_to, active
       FROM location_offers
       WHERE location_key IN ($1, $2)
       ORDER BY offer_name`,
      [locationKey, zoneKey]
    );
    res.json(rows);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

router.get("/", async (req, res) => {
  const building = String(req.query.building || "").trim();
  const zoneName = String(req.query.zone_name || "").trim();
  const category = String(req.query.location_category || "").trim();
  if (!building) {
    return res.status(400).json({ error: "Building is required" });
  }
  try {
    const locationKey = makeLocationKey(building, zoneName, category);
    const zoneKey = makeLocationKey("", zoneName, category);
    const { rows } = await query(
      `SELECT lo.id, lo.offer_name, lo.description, lo.price, lo.discount_details, lo.valid_from, lo.valid_to, lo.active, lo.package_id,
              ARRAY_TO_STRING(cp.company_names, ', ') AS company_names
         FROM location_offers lo
         LEFT JOIN catalog_packages cp ON cp.id = lo.package_id
        WHERE lo.location_key IN ($1, $2) AND lo.active = true
          AND (lo.valid_from IS NULL OR lo.valid_from <= CURRENT_DATE)
          AND (lo.valid_to IS NULL OR lo.valid_to >= CURRENT_DATE)
        ORDER BY lo.offer_name`,
      [locationKey, zoneKey]
    );
    res.json(rows);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Address-first lookup: match a customer's spoken address to saved coverage
// locations and return the packages/discounts available for each match.
router.get("/package-plans", async (req, res) => {
  const building = String(req.query.building || "").trim();
  const zoneName = String(req.query.zone_name || "").trim();
  const category = String(req.query.location_category || "").trim();
  if (!building) return res.status(400).json({ error: "Choose a saved location first" });
  try {
    const { rows } = await query(
      `WITH promotions AS (
         SELECT o.id, o.offer_name AS name, o.description AS details, o.package_id,
                o.valid_from, o.valid_to
           FROM catalog_offers o WHERE o.active = TRUE
         UNION ALL
         SELECT d.id, d.discount_name AS name, d.discount_details AS details, d.package_id,
                d.valid_from, d.valid_to
           FROM catalog_discounts d WHERE d.active = TRUE
       )
       SELECT DISTINCT ON (l.id, p.id)
              l.id AS location_id, l.package AS location_category,
              p.id AS package_id, p.package_name, p.package_code, p.description, p.price,
              ARRAY_TO_STRING(p.company_names, ', ') AS company_names,
              COALESCE(promo.promotion_names, '') AS promotion_names,
              COALESCE(promo.promotion_details, '') AS promotion_details
         FROM locations l
         JOIN catalog_packages p ON p.active = TRUE
          AND ((p.building_mode = 'all' AND l.package = ANY(p.zone_categories))
            OR (p.building_mode = 'selected' AND EXISTS (
              SELECT 1 FROM location_packages lp WHERE lp.package_id = p.id AND lp.location_id = l.id
            )))
         LEFT JOIN LATERAL (
           SELECT STRING_AGG(DISTINCT promotion.name, ', ' ORDER BY promotion.name) AS promotion_names,
                  STRING_AGG(DISTINCT NULLIF(promotion.details, ''), ' | ' ORDER BY NULLIF(promotion.details, ''))
                    FILTER (WHERE NULLIF(promotion.details, '') IS NOT NULL) AS promotion_details
             FROM promotions promotion
            WHERE (promotion.package_id = p.id OR EXISTS (
                    SELECT 1 FROM package_discount_links pdl
                     WHERE pdl.discount_id = promotion.id AND pdl.package_id = p.id
                  ))
              AND (promotion.valid_from IS NULL OR promotion.valid_from <= CURRENT_DATE)
              AND (promotion.valid_to IS NULL OR promotion.valid_to >= CURRENT_DATE)
         ) promo ON TRUE
        WHERE l.active = TRUE
          AND LOWER(BTRIM(l.building)) = LOWER(BTRIM($1))
          AND ($2 = '' OR LOWER(BTRIM(COALESCE(l.zone_name, ''))) = LOWER(BTRIM($2)))
          AND ($3 = '' OR LOWER(BTRIM(COALESCE(l.package, ''))) = LOWER(BTRIM($3)))
        ORDER BY l.id, p.id, p.package_name`,
      [building, zoneName, category]
    );
    res.json(rows);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

router.get("/serviceability", async (req, res) => {
  const address = String(req.query.address || "").trim();
  if (address.length < 2) {
    return res.status(400).json({ error: "Enter a customer address or zone to check" });
  }

  try {
    // Catalog boht bara hai (lakhon locations) — pehle 5000 scan karne se
    // aksar buildings kabhi match nahi hote thay. Ab candidates pehle SQL
    // mein dhundhe jate hain: (A) poora address building/zone/GA/category
    // mein contains, warna (B) address ke tokens par ILIKE, warna (C) purana
    // fallback. Scoring bilkul pehle jaisi hi hai.
    const scoreCandidates = (candidateRows) => candidateRows
      .map(location => {
        const buildingScore = locationMatchScore(address, location.building);
        const zoneScore = locationMatchScore(address, location.zone_name);
        return {
          location,
          score: Math.max(buildingScore, zoneScore, bestLocationMatch(address, location)),
          buildingScore,
          zoneScore
        };
      })
      .filter(item => item.score >= 35)
      .sort((a, b) => b.score - a.score)
      .slice(0, 25);

    const locationColumns = "SELECT id, building, zone_name, package, ga_id, latitude, longitude FROM locations";

    const { rows: exactRows } = await query(
      `${locationColumns}
        WHERE building IS NOT NULL AND BTRIM(building) <> ''
          AND (building ILIKE $1 OR zone_name ILIKE $1 OR ga_id ILIKE $1 OR package ILIKE $1)
        ORDER BY building
        LIMIT 5000`,
      [`%${address}%`]
    );
    let scored = scoreCandidates(exactRows);

    if (!scored.length) {
      const addressTokens = locationTokens(address).slice(0, 12);
      if (addressTokens.length) {
        const tokenCondition = addressTokens.map((_, index) =>
          `(building ILIKE $${index + 1} OR zone_name ILIKE $${index + 1} OR ga_id ILIKE $${index + 1} OR package ILIKE $${index + 1})`
        ).join(" OR ");
        const { rows: tokenRows } = await query(
          `${locationColumns}
            WHERE building IS NOT NULL AND BTRIM(building) <> ''
              AND (${tokenCondition})
            ORDER BY building
            LIMIT 5000`,
          addressTokens.map(token => `%${token}%`)
        );
        scored = scoreCandidates(tokenRows);
      }
    }

    if (!scored.length) {
      const { rows: fallbackRows } = await query(
        `${locationColumns}
          WHERE building IS NOT NULL AND BTRIM(building) <> ''
          ORDER BY building
          LIMIT 5000`
      );
      scored = scoreCandidates(fallbackRows);
    }

    if (!scored.length) {
      return res.json({
        serviceable: false,
        status: "not_available",
        message: "Service is not available in this area/zone.",
        matches: []
      });
    }

    const buildingMatches = scored.filter(item => item.buildingScore >= 70);
    const zoneMatches = scored.filter(item => item.zoneScore >= 70);
    const matches = buildingMatches.length ? buildingMatches : zoneMatches.length ? zoneMatches : scored;
    const matchType = buildingMatches.length ? "building" : "zone";

    // The location catalog can contain the same building under multiple
    // categories (INZONE, FNE, TAWN). Group these into one customer-facing
    // address so the agent does not see confusing duplicates.
    const groupedMatches = new Map();
    for (const item of matches) {
      const { building, zone_name: zoneName } = item.location;
      const groupKey = `${normalizedLocationPart(building)}\u0000${normalizedLocationPart(zoneName)}`;
      if (!groupedMatches.has(groupKey)) {
        groupedMatches.set(groupKey, {
          building,
          zone_name: zoneName,
          ga_id: item.location.ga_id,
          latitude: item.location.latitude,
          longitude: item.location.longitude,
          matchType: item.buildingScore >= 70 ? "building" : "zone",
          matchScore: item.score,
          categories: new Map(),
          locationIds: new Set()
        });
      }
      const group = groupedMatches.get(groupKey);
      group.locationIds.add(item.location.id);
      const category = String(item.location.package || "").trim();
      if (category) group.categories.set(normalizedLocationPart(category), category);
      if (item.score > group.matchScore) group.matchScore = item.score;
    }

    const groups = Array.from(groupedMatches.values());
    const matchKeys = new Set();
    for (const group of groups) {
      for (const category of group.categories.values()) {
        matchKeys.add(makeLocationKey(group.building, group.zone_name, category));
        matchKeys.add(makeLocationKey("", group.zone_name, category));
      }
      matchKeys.add(makeLocationKey(group.building, group.zone_name, ""));
    }
    const { rows: offers } = await query(
      `SELECT id, location_key, building, zone_name, location_category,
              offer_name, description, price, discount_details, valid_from, valid_to, active
       FROM location_offers
       WHERE location_key = ANY($1::text[]) AND active = true
         AND (valid_from IS NULL OR valid_from <= CURRENT_DATE)
         AND (valid_to IS NULL OR valid_to >= CURRENT_DATE)
       ORDER BY offer_name`,
      [Array.from(matchKeys)]
    );

    const locationIds = groups.flatMap(group => Array.from(group.locationIds));
    const { rows: packagePlans } = await query(
      `WITH promotions AS (
         SELECT o.id, o.offer_name AS name, o.description AS details, o.package_id,
                o.valid_from, o.valid_to
           FROM catalog_offers o WHERE o.active = TRUE
         UNION ALL
         SELECT d.id, d.discount_name AS name, d.discount_details AS details, d.package_id,
                d.valid_from, d.valid_to
           FROM catalog_discounts d WHERE d.active = TRUE
       )
       SELECT DISTINCT ON (l.id, p.id)
              l.id AS location_id, l.package AS location_category,
              p.id AS package_id, p.package_name, p.package_code, p.description, p.price,
              ARRAY_TO_STRING(p.company_names, ', ') AS company_names,
              COALESCE(promo.promotion_names, '') AS promotion_names,
              COALESCE(promo.promotion_details, '') AS promotion_details
         FROM locations l
         JOIN catalog_packages p ON p.active = TRUE
          AND ((p.building_mode = 'all' AND l.package = ANY(p.zone_categories))
            OR (p.building_mode = 'selected' AND EXISTS (
              SELECT 1 FROM location_packages lp WHERE lp.package_id = p.id AND lp.location_id = l.id
            )))
         LEFT JOIN LATERAL (
           SELECT STRING_AGG(DISTINCT promotion.name, ', ' ORDER BY promotion.name) AS promotion_names,
                  STRING_AGG(DISTINCT NULLIF(promotion.details, ''), ' | ' ORDER BY NULLIF(promotion.details, ''))
                    FILTER (WHERE NULLIF(promotion.details, '') IS NOT NULL) AS promotion_details
             FROM promotions promotion
            WHERE (promotion.package_id = p.id OR EXISTS (
                    SELECT 1 FROM package_discount_links pdl
                     WHERE pdl.discount_id = promotion.id AND pdl.package_id = p.id
                  ))
              AND (promotion.valid_from IS NULL OR promotion.valid_from <= CURRENT_DATE)
              AND (promotion.valid_to IS NULL OR promotion.valid_to >= CURRENT_DATE)
         ) promo ON TRUE
        WHERE l.id = ANY($1::uuid[])
        ORDER BY l.id, p.id`,
      [locationIds]
    );

    const resultMatches = groups.map(group => {
      const categories = Array.from(group.categories.values());
      const locationIdSet = group.locationIds;
      const directKeys = new Set([
        makeLocationKey(group.building, group.zone_name, ""),
        ...categories.map(category => makeLocationKey(group.building, group.zone_name, category))
      ]);
      const zoneKeys = new Set(categories.map(category => makeLocationKey("", group.zone_name, category)));
      const directOffers = offers.filter(offer => directKeys.has(offer.location_key));
      const zoneOffers = offers.filter(offer => zoneKeys.has(offer.location_key));
      const availableOffers = directOffers.length ? directOffers : zoneOffers;
      return {
        building: group.building,
        zone_name: group.zone_name,
        location_category: categories[0] || "",
        categories,
        ga_id: group.ga_id,
        latitude: group.latitude,
        longitude: group.longitude,
        matchType: group.matchType,
        matchScore: group.matchScore,
        offers: availableOffers,
        packages: packagePlans.filter(plan => locationIdSet.has(plan.location_id)),
        offerSource: directOffers.length ? "building" : zoneOffers.length ? "zone" : "none"
      };
    });

    const hasPackages = resultMatches.some(match => match.packages.length > 0);
    const hasOffers = resultMatches.some(match => match.offers.length > 0);
    res.json({
      serviceable: true,
      status: matchType === "building" ? "available" : "zone_available",
      matchType,
      hasOffers: hasOffers || hasPackages,
      message: hasPackages
        ? "Service and package plans are available for this address."
        : hasOffers
        ? matchType === "building"
          ? "Service is available."
          : "This zone is serviceable. Confirm the customer's building to see its offers."
        : "This area is covered, but no package plans are assigned to the matched location.",
      matches: resultMatches
    });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

router.post("/", canManageOffers, async (req, res) => {
  try {
    const zoneLevel = req.body?.zone_level === true;
    const offer = validateOfferInput(zoneLevel
      ? { ...req.body, building: req.body.building || "zone" }
      : req.body);
    if (zoneLevel) {
      if (!offer.zoneName) {
        return res.status(400).json({ error: "Zone name is required for a zone-level offer" });
      }
      offer.locationKey = makeLocationKey("", offer.zoneName, offer.category);
    } else if (!await locationExists({ query }, offer)) {
      return res.status(400).json({ error: "The selected area was not found in the location catalog" });
    }
    const { rows } = await query(
      `INSERT INTO location_offers (
         location_key, building, zone_name, location_category, offer_name,
         description, price, discount_details, valid_from, valid_to, active, created_by
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
       RETURNING *`,
      [
        offer.locationKey,
        zoneLevel ? "" : offer.building,
        offer.zoneName,
        offer.category,
        offer.offerName,
        offer.description,
        offer.price,
        offer.discountDetails,
        offer.validFrom,
        offer.validTo,
        offer.active,
        req.user.id
      ]
    );
    res.status(201).json(rows[0]);
  } catch (error) {
    if (error.code === "23505") return res.status(409).json({ error: "This offer already exists for the selected area" });
    res.status(error.code ? 500 : 400).json({ error: error.message });
  }
});

router.post("/bulk", canManageOffers, async (req, res) => {
  const rawIds = req.body?.location_ids;
  if (!Array.isArray(rawIds) || rawIds.length === 0 || rawIds.length > 2000 ||
      rawIds.some(id => typeof id !== "string" || !uuidPattern.test(id))) {
    return res.status(400).json({ error: "Select between 1 and 2000 valid locations" });
  }
  const locationIds = Array.from(new Set(rawIds));
  if (locationIds.length !== rawIds.length) {
    return res.status(400).json({ error: "Duplicate locations were selected" });
  }

  let offer;
  try {
    offer = validateOfferInput({
      building: "bulk",
      offer_name: req.body.offer_name,
      description: req.body.description,
      price: req.body.price,
      discount_details: req.body.discount_details,
      valid_from: req.body.valid_from,
      valid_to: req.body.valid_to,
      active: req.body.active
    });
  } catch (error) {
    return res.status(400).json({ error: error.message });
  }

  let client;
  try {
    client = await getClient();
    await client.query("BEGIN");
    const { rows: locations } = await client.query(
      `SELECT id, building, zone_name, package AS location_category
       FROM locations WHERE id = ANY($1::uuid[])`,
      [locationIds]
    );
    if (locations.length !== locationIds.length) {
      await client.query("ROLLBACK");
      return res.status(400).json({ error: "One or more selected locations no longer exist. Refresh and try again." });
    }

    const offers = locations.map(location => ({
      location_key: makeLocationKey(location.building, location.zone_name, location.location_category),
      building: location.building,
      zone_name: location.zone_name || "",
      location_category: location.location_category || "",
      offer_name: offer.offerName,
      description: offer.description,
      price: offer.price,
      discount_details: offer.discountDetails,
      valid_from: offer.validFrom,
      valid_to: offer.validTo,
      active: offer.active,
      created_by: req.user.id
    }));
    const offerRows = buildValuesClause(offers, [
      "location_key", "building", "zone_name", "location_category", "offer_name",
      "description", "price", "discount_details", "valid_from", "valid_to", "active", "created_by"
    ]);
    const conflictValues = buildValuesClause(
      offers.map((item, index) => ({
        location_id: locations[index].id,
        location_key: item.location_key,
        offer_name: item.offer_name
      })),
      ["location_id", "location_key", "offer_name"]
    );
    const { rows: conflicts } = await client.query(
      `SELECT l.building, l.zone_name, l.package AS location_category
       FROM (VALUES ${conflictValues.values}) AS i(location_id, location_key, offer_name)
       JOIN location_offers o
         ON o.location_key = i.location_key AND LOWER(o.offer_name) = LOWER(i.offer_name)
       JOIN locations l ON l.id = i.location_id`,
      conflictValues.params
    );
    if (conflicts.length) {
      await client.query("ROLLBACK");
      return res.status(409).json({
        error: `This offer already exists at ${conflicts.length} selected location(s). No locations were changed.`,
        conflicts: conflicts.slice(0, 20),
        conflict_count: conflicts.length
      });
    }

    await client.query(
      `INSERT INTO location_offers (
         location_key, building, zone_name, location_category, offer_name,
         description, price, discount_details, valid_from, valid_to, active, created_by
       ) VALUES ${offerRows.values}`,
      offerRows.params
    );
    await client.query("COMMIT");
    res.status(201).json({ assigned: offers.length });
  } catch (error) {
    if (client) await client.query("ROLLBACK");
    if (error.code === "23505") {
      return res.status(409).json({ error: "An offer with this name already exists for a selected location. No locations were changed." });
    }
    res.status(error.code ? 500 : 400).json({ error: error.message });
  } finally {
    if (client) client.release();
  }
});

router.put("/:id", canManageOffers, async (req, res) => {
  if (!uuidPattern.test(req.params.id)) return res.status(400).json({ error: "Invalid offer id" });
  try {
    const offer = validateOfferInput({ ...req.body, building: "update", zone_name: "update" });
    const { rows } = await query(
      `UPDATE location_offers SET
         offer_name = $1, description = $2, price = $3, discount_details = $4,
         valid_from = $5, valid_to = $6, active = $7, updated_at = CURRENT_TIMESTAMP
       WHERE id = $8
       RETURNING *`,
      [
        offer.offerName, offer.description, offer.price, offer.discountDetails,
        offer.validFrom, offer.validTo, offer.active, req.params.id
      ]
    );
    if (!rows.length) return res.status(404).json({ error: "Offer not found" });
    res.json(rows[0]);
  } catch (error) {
    if (error.code === "23505") return res.status(409).json({ error: "This offer name already exists for the area" });
    res.status(error.code ? 500 : 400).json({ error: error.message });
  }
});

router.delete("/:id", canDeleteOffers, async (req, res) => {
  if (!uuidPattern.test(req.params.id)) return res.status(400).json({ error: "Invalid offer id" });
  try {
    const { rowCount } = await query("DELETE FROM location_offers WHERE id = $1", [req.params.id]);
    if (!rowCount) return res.status(404).json({ error: "Offer not found" });
    res.json({ success: true });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

router.post("/import-catalog/:entity", canManageOffers, binaryUpload, async (req, res) => {
  const entity = String(req.params.entity || "").toLowerCase();
  if (!["location", "package", "offer", "discount"].includes(entity)) {
    return res.status(400).json({ error: "Choose a valid catalog type" });
  }
  if (!Buffer.isBuffer(req.body) || !req.body.length) {
    return res.status(400).json({ error: "Upload a non-empty Excel or CSV file" });
  }
  let records;
  try {
    const workbook = XLSX.read(req.body, { type: "buffer", cellDates: true, dense: true });
    records = workbook.SheetNames.flatMap(sheetName =>
      XLSX.utils.sheet_to_json(workbook.Sheets[sheetName], { defval: "" }).map(row => {
        const fields = {};
        for (const [key, value] of Object.entries(row)) fields[normalizeHeader(key)] = value;
        const pick = (...keys) => {
          for (const key of keys) if (String(fields[key] ?? "").trim()) return String(fields[key]).trim();
          return "";
        };
        if (entity === "location") return {
          building: pick("building", "building_name", "tower", "community", "location"),
          area_name: pick("area_name", "area", "community"),
          zone_name: pick("zone_name", "zone"),
          sub_zone: pick("sub_zone", "zone_subname", "zone_sub_name", "subzone", "neighborhood"),
          zone_type: pick("location_category", "category", "zone_type", "zone_category", "area_type", "location_type"),
          area_type: pick("location_category", "category", "zone_type", "zone_category", "area_type", "location_type"),
          location_category: pick("location_category", "category", "zone_type", "zone_category", "area_type", "location_type"),
          full_address: pick("full_address", "complete_address", "address", "address_line", "street_address"),
          country: pick("country", "country_name"),
          emirate: pick("emirate", "city"),
          postal_code: pick("postal_code", "postcode", "zip", "zip_code"),
          zone_id: pick("zone_id", "zoneid"),
          ga_id: pick("ga_id", "gaid", "gid"),
          cid: pick("cid", "customer_id"),
          retail_4_regions: pick("retail_4_regions", "retail_region", "retail_regions"),
          retail_16_areas: pick("retail_16_areas", "retail_areas"),
          latitude: pick("latitude", "lat"), longitude: pick("longitude", "lon", "lng"),
          active: pick("active", "status")
        };
        if (entity === "package") return {
          packageName: pick("package_name", "package", "plan_name", "name"),
          packageCode: pick("package_code", "code", "sku"),
          description: pick("description", "package_description", "details"),
          price: fields.price || fields.monthly_price || fields.amount || "",
          zoneCategories: pick("zone_categories", "location_categories", "location_category", "category", "zone_type"),
          companyNames: pick("company_names", "companies", "company"),
          internetType: pick("internet_type", "internet", "connection_type"),
          buildingMode: pick("building_mode") || "all"
        };
        if (entity === "offer") return {
          offerName: pick("offer_name", "catalog_offer_name", "discount_name", "promotion_name", "promo_name", "name"),
          offerCode: pick("offer_code", "discount_code", "promo_code", "code"),
          description: pick("description", "offer_description", "discount_details", "terms", "details", "discount", "promotion"),
          zoneType: pick("zone_type", "zone_type_area_type", "location_category", "category"),
          companyName: pick("company_name", "company"),
          packageId: pick("package_id"),
          packageName: pick("package_name", "package"),
          validFrom: pick("valid_from", "start_date"),
          validTo: pick("valid_to", "end_date", "expiry_date")
        };
        return {
          discountName: pick("discount_name", "promotion_name", "promo_name", "name"),
          discountCode: pick("discount_code", "promo_code", "code"),
          discountDetails: pick("discount_details", "details", "discount", "promotion"),
          validFrom: pick("valid_from", "start_date"),
          validTo: pick("valid_to", "end_date", "expiry_date")
        };
      })
    ).filter(record => Object.values(record).some(value => String(value ?? "").trim()));
    if (!records.length) return res.status(400).json({ error: "The file has no data rows for this catalog" });
  } catch (error) {
    return res.status(400).json({ error: `Could not read the uploaded file: ${error.message}` });
  }

  let client;
  try {
    client = await getClient();
    await client.query("BEGIN");
    let created = 0;
    let updated = 0;
    for (let index = 0; index < records.length; index++) {
      const row = records[index];
      if (entity === "location") {
        if (!row.building) throw new Error(`Row ${index + 2}: building is required`);
        const locationTextFields = ["area_name", "zone_name", "sub_zone", "zone_type", "area_type", "location_category", "full_address", "country", "postal_code", "zone_id", "ga_id", "cid", "retail_4_regions", "retail_16_areas"];
        const fieldLimits = { building: 255, area_name: 255, zone_name: 255, sub_zone: 255, zone_type: 100, area_type: 100, location_category: 50, full_address: 2000, country: 100, postal_code: 30, zone_id: 50, ga_id: 100, cid: 100, retail_4_regions: 255, retail_16_areas: 255 };
        if (row.building.length > fieldLimits.building || locationTextFields.some(field => row[field].length > fieldLimits[field])) {
          throw new Error(`Row ${index + 2}: a location field exceeds its maximum length`);
        }
        const activeText = row.active.trim().toLowerCase();
        row.active = !["false", "0", "no", "inactive", "draft"].includes(activeText);
        row.latitude = row.latitude ? Number(row.latitude) : null;
        row.longitude = row.longitude ? Number(row.longitude) : null;
        if ((row.latitude === null) !== (row.longitude === null) || (row.latitude !== null && (!Number.isFinite(row.latitude) || row.latitude < -90 || row.latitude > 90 || !Number.isFinite(row.longitude) || row.longitude < -180 || row.longitude > 180))) {
          throw new Error(`Row ${index + 2}: latitude and longitude must be valid and provided together`);
        }
        const existing = await client.query(
          `SELECT id FROM locations WHERE LOWER(BTRIM(building)) = LOWER($1)
            AND LOWER(BTRIM(COALESCE(zone_name, ''))) = LOWER($2)
            AND LOWER(BTRIM(COALESCE(package, ''))) = LOWER($3) LIMIT 1`,
          [row.building, row.zone_name, row.location_category]
        );
        if (existing.rows.length) {
          await client.query(
            `UPDATE locations SET area_name=COALESCE(NULLIF($1,''),area_name), sub_zone=COALESCE(NULLIF($2,''),sub_zone),
               zone_type=COALESCE(NULLIF($3,''),zone_type), area_type=COALESCE(NULLIF($4,''),area_type),
               full_address=COALESCE(NULLIF($5,''),full_address), country=COALESCE(NULLIF($6,''),country),
               postal_code=COALESCE(NULLIF($7,''),postal_code), emirate=COALESCE(NULLIF($8,''),emirate),
               zone_id=COALESCE(NULLIF($9,''),zone_id), ga_id=COALESCE(NULLIF($10,''),ga_id),
               cid=COALESCE(NULLIF($11,''),cid), retail_4_regions=COALESCE(NULLIF($12,''),retail_4_regions),
               retail_16_areas=COALESCE(NULLIF($13,''),retail_16_areas), latitude=COALESCE($14,latitude),
               longitude=COALESCE($15,longitude), active=$16 WHERE id=$17`,
            [row.area_name, row.sub_zone, row.zone_type, row.area_type, row.full_address, row.country,
              row.postal_code, row.emirate, row.zone_id, row.ga_id, row.cid, row.retail_4_regions,
              row.retail_16_areas, row.latitude, row.longitude, row.active, existing.rows[0].id]
          );
          updated++;
        } else {
          await client.query(
            `INSERT INTO locations (building, area_name, zone_name, sub_zone, zone_type, area_type, package, full_address, country, postal_code, emirate, zone_id, ga_id, cid, retail_4_regions, retail_16_areas, latitude, longitude, active)
             VALUES ($1,$2,NULLIF($3,''),NULLIF($4,''),NULLIF($5,''),NULLIF($6,''),NULLIF($7,''),$8,$9,$10,NULLIF($11,''),NULLIF($12,''),NULLIF($13,''),NULLIF($14,''),NULLIF($15,''),NULLIF($16,''),$17,$18,$19)`,
            [row.building, row.area_name, row.zone_name, row.sub_zone, row.zone_type, row.area_type, row.location_category, row.full_address, row.country, row.postal_code, row.emirate, row.zone_id, row.ga_id, row.cid, row.retail_4_regions, row.retail_16_areas, row.latitude, row.longitude, row.active]
          );
          created++;
        }
      } else if (entity === "package") {
        if (!row.packageName) throw new Error(`Row ${index + 2}: package_name is required`);
        const saved = await savePackageCatalogRow(client, {
          ...row,
          price: parsePrice(row.price, index + 2)
        });
        saved.created ? created++ : updated++;
      } else if (entity === "offer") {
        if (!row.offerName) throw new Error(`Row ${index + 2}: offer_name is required`);
        const saved = await saveOfferCatalogRow(client, {
          ...row,
          validFrom: parseDate(row.validFrom, index + 2, "valid_from"),
          validTo: parseDate(row.validTo, index + 2, "valid_to")
        });
        saved.created ? created++ : updated++;
      } else {
        if (!row.discountName) throw new Error(`Row ${index + 2}: discount_name is required`);
        const saved = await saveDiscountCatalogRow(client, {
          ...row,
          validFrom: parseDate(row.validFrom, index + 2, "valid_from"),
          validTo: parseDate(row.validTo, index + 2, "valid_to")
        });
        saved.created ? created++ : updated++;
      }
    }
    await client.query("COMMIT");
    res.status(201).json({ entity, created, updated });
  } catch (error) {
    if (client) await client.query("ROLLBACK");
    res.status(400).json({ error: error.message });
  } finally {
    if (client) client.release();
  }
});

router.post("/import", canManageOffers, binaryUpload, async (req, res) => {
  if (!Buffer.isBuffer(req.body) || req.body.length === 0) {
    return res.status(400).json({ error: "Upload a non-empty Excel or CSV file" });
  }

  let importedData;
  try {
    const workbook = XLSX.read(req.body, { type: "buffer", cellDates: true, dense: true });
    if (!workbook.SheetNames.length) {
      return res.status(400).json({ error: "The uploaded file has no worksheets" });
    }
    importedData = parseWorkbook(workbook);
    if (importedData.rowErrors.length) {
      return res.status(400).json({ error: "Some worksheet rows could not be read", errors: importedData.rowErrors });
    }
    if (!importedData.locations.length && !importedData.packages.length && !importedData.discounts.length) {
      return res.status(400).json({ error: "No location, package, or discount records were found in the uploaded worksheets" });
    }
  } catch (error) {
    return res.status(400).json({ error: error.message });
  }

  let client;
  try {
    client = await getClient();
    await client.query("BEGIN");
    let locationsCreated = 0;
    let locationsUpdated = 0;
    let packagesCreated = 0;
    let packagesUpdated = 0;
    let discountsCreated = 0;
    let discountsUpdated = 0;
    let assignmentsLinked = 0;
    let unlinkedAssignments = 0;
    let unlinkedDiscounts = 0;
    const packageIds = new Map();
    const discountIds = new Map();
    const touchedOfferIds = new Set();
    let firstLinkedLocation = null;

    const locationColumns = [
      "location_key", "building", "zone_name", "category", "ga_id", "area_type",
      "retail_4_regions", "retail_16_areas", "emirate", "zone_id",
      "taawun_project_code", "taawun_project_name", "zone_type", "sub_zone", "pis_area",
      "residential_units", "latitude", "longitude"
    ];
    for (let offset = 0; offset < importedData.locations.length; offset += importBatchSize) {
      const batch = importedData.locations.slice(offset, offset + importBatchSize).map(location => ({
        location_key: location.locationKey,
        building: location.building,
        zone_name: location.zoneName,
        category: location.category,
        ga_id: location.gaId,
        area_type: location.areaType,
        retail_4_regions: location.retail4Regions,
        retail_16_areas: location.retail16Areas,
        emirate: location.emirate,
        zone_id: location.zoneId,
        taawun_project_code: location.taawunProjectCode,
        taawun_project_name: location.taawunProjectName,
        zone_type: location.zoneType,
        sub_zone: location.subZone,
        pis_area: location.pisArea,
        residential_units: location.residentialUnits,
        latitude: location.latitude,
        longitude: location.longitude
      }));
      const { values, params } = buildValuesClause(batch, locationColumns);
      const result = await client.query(
        `WITH incoming AS (
           SELECT raw.location_key::text AS location_key,
             raw.building::text AS building,
             raw.zone_name::text AS zone_name,
             raw.category::text AS category,
             raw.ga_id::text AS ga_id,
             raw.area_type::text AS area_type,
             raw.retail_4_regions::text AS retail_4_regions,
             raw.retail_16_areas::text AS retail_16_areas,
             raw.emirate::text AS emirate,
             raw.zone_id::text AS zone_id,
             raw.taawun_project_code::text AS taawun_project_code,
             raw.taawun_project_name::text AS taawun_project_name,
             raw.zone_type::text AS zone_type,
             raw.sub_zone::text AS sub_zone,
             raw.pis_area::text AS pis_area,
             raw.residential_units::text AS residential_units,
             raw.latitude::numeric AS latitude,
             raw.longitude::numeric AS longitude
           FROM (VALUES ${values}) AS raw (
             location_key, building, zone_name, category, ga_id, area_type,
             retail_4_regions, retail_16_areas, emirate, zone_id,
             taawun_project_code, taawun_project_name, zone_type, sub_zone, pis_area,
              residential_units, latitude, longitude, active
           )
         ),
         updated AS (
           UPDATE locations l SET
             ga_id = COALESCE(NULLIF(i.ga_id, ''), l.ga_id),
             area_type = COALESCE(NULLIF(i.area_type, ''), l.area_type),
             retail_4_regions = COALESCE(NULLIF(i.retail_4_regions, ''), l.retail_4_regions),
             retail_16_areas = COALESCE(NULLIF(i.retail_16_areas, ''), l.retail_16_areas),
             emirate = COALESCE(NULLIF(i.emirate, ''), l.emirate),
             zone_id = COALESCE(NULLIF(i.zone_id, ''), l.zone_id),
             taawun_project_code = COALESCE(NULLIF(i.taawun_project_code, ''), l.taawun_project_code),
             taawun_project_name = COALESCE(NULLIF(i.taawun_project_name, ''), l.taawun_project_name),
             zone_type = COALESCE(NULLIF(i.zone_type, ''), l.zone_type),
             sub_zone = COALESCE(NULLIF(i.sub_zone, ''), l.sub_zone),
             pis_area = COALESCE(NULLIF(i.pis_area, ''), l.pis_area),
             residential_units = COALESCE(NULLIF(i.residential_units, ''), l.residential_units),
             latitude = COALESCE(i.latitude, l.latitude),
             longitude = COALESCE(i.longitude, l.longitude)
           FROM incoming i
           WHERE LOWER(BTRIM(COALESCE(l.building, ''))) = LOWER(i.building)
             AND LOWER(BTRIM(COALESCE(l.zone_name, ''))) = LOWER(i.zone_name)
             AND LOWER(BTRIM(COALESCE(l.package, ''))) = LOWER(i.category)
           RETURNING l.id
         ),
         inserted AS (
           INSERT INTO locations (
             building, zone_name, package, ga_id, area_type, retail_4_regions,
             retail_16_areas, emirate, zone_id, taawun_project_code, taawun_project_name,
             zone_type, sub_zone, pis_area, residential_units, latitude, longitude
           )
           SELECT i.building, i.zone_name, i.category, NULLIF(i.ga_id, ''),
             NULLIF(i.area_type, ''), NULLIF(i.retail_4_regions, ''),
             NULLIF(i.retail_16_areas, ''), NULLIF(i.emirate, ''), NULLIF(i.zone_id, ''),
             NULLIF(i.taawun_project_code, ''), NULLIF(i.taawun_project_name, ''),
             NULLIF(i.zone_type, ''), NULLIF(i.sub_zone, ''), NULLIF(i.pis_area, ''),
             NULLIF(i.residential_units, ''), i.latitude, i.longitude
           FROM incoming i
           WHERE NOT EXISTS (
             SELECT 1 FROM locations l
             WHERE LOWER(BTRIM(COALESCE(l.building, ''))) = LOWER(i.building)
               AND LOWER(BTRIM(COALESCE(l.zone_name, ''))) = LOWER(i.zone_name)
               AND LOWER(BTRIM(COALESCE(l.package, ''))) = LOWER(i.category)
           )
           RETURNING id
         )
         SELECT (SELECT COUNT(*) FROM inserted)::int AS created,
           (SELECT COUNT(*) FROM updated)::int AS updated`,
        params
      );
      locationsCreated += result.rows[0].created;
      locationsUpdated += result.rows[0].updated;
    }

    for (const item of importedData.packages) {
      const saved = await savePackageCatalogRow(client, item);
      packageIds.set(item.key, saved.id);
      if (saved.created) packagesCreated++;
      else packagesUpdated++;
      await client.query(
        `UPDATE location_offers SET package_id = $1
         WHERE package_id IS NULL AND LOWER(BTRIM(offer_name)) = LOWER($2)`,
        [saved.id, item.packageName]
      );
    }

    for (const item of importedData.discounts) {
      const saved = await saveDiscountCatalogRow(client, item);
      discountIds.set(item.key, saved.id);
      if (saved.created) discountsCreated++;
      else discountsUpdated++;
    }

    for (const link of importedData.packageDiscountLinks) {
      const packageId = packageIds.get(link.packageKey);
      const discountId = discountIds.get(link.discountKey);
      if (!packageId || !discountId) {
        throw new Error("A package/discount reference could not be resolved. Check that the sheet includes a package name or code.");
      }
      await client.query(
        `INSERT INTO package_discount_links (package_id, discount_id)
         VALUES ($1, $2) ON CONFLICT DO NOTHING`,
        [packageId, discountId]
      );
    }

    for (const assignment of importedData.assignments) {
      const packageId = packageIds.get(assignment.packageKey);
      if (!packageId) throw new Error(`Could not resolve package "${assignment.packageName}"`);
      const targets = await findLocationTargets(client, assignment.location);
      if (!targets.length) {
        unlinkedAssignments++;
        continue;
      }
      const offerRows = targets.map(location => ({
        location_key: makeLocationKey(location.building, location.zone_name, location.location_category),
        location_id: location.id,
        building: location.building,
        zone_name: location.zone_name || "",
        location_category: location.location_category || "",
        package_id: packageId,
        offer_name: assignment.packageName,
        description: assignment.description || "",
        price: assignment.price,
        created_by: req.user.id
      }));
      const values = buildValuesClause(offerRows, [
        "location_key", "location_id", "building", "zone_name", "location_category",
        "package_id", "offer_name", "description", "price", "created_by"
      ]);
      const { rows, rowCount } = await client.query(
        `INSERT INTO location_offers (
           location_key, location_id, building, zone_name, location_category, package_id,
           offer_name, description, price, created_by
         ) VALUES ${values.values}
         ON CONFLICT (location_key, (LOWER(offer_name))) DO UPDATE SET
           location_id = EXCLUDED.location_id,
           package_id = EXCLUDED.package_id,
           offer_name = EXCLUDED.offer_name,
           description = COALESCE(NULLIF(EXCLUDED.description, ''), location_offers.description),
           price = COALESCE(EXCLUDED.price, location_offers.price),
           updated_at = CURRENT_TIMESTAMP
         RETURNING id`,
        values.params
      );
      assignmentsLinked += rowCount;
      rows.forEach(row => touchedOfferIds.add(row.id));
      if (!firstLinkedLocation) {
        firstLinkedLocation = {
          building: targets[0].building,
          zone_name: targets[0].zone_name,
          location_category: targets[0].location_category
        };
      }
    }

    const packageIdList = Array.from(new Set(packageIds.values()));
    if (packageIdList.length) {
      const { rows } = await client.query(
        `INSERT INTO location_offer_discounts (offer_id, discount_id)
         SELECT lo.id, pdl.discount_id
         FROM location_offers lo
         JOIN package_discount_links pdl ON pdl.package_id = lo.package_id
         WHERE lo.package_id = ANY($1::uuid[])
         ON CONFLICT DO NOTHING
         RETURNING offer_id`,
        [packageIdList]
      );
      rows.forEach(row => touchedOfferIds.add(row.offer_id));
    }

    for (const assignment of importedData.locationDiscountAssignments) {
      const discountId = discountIds.get(assignment.discountKey);
      if (!discountId) throw new Error("Could not resolve a discount reference");
      const targets = await findLocationTargets(client, assignment.location);
      const targetIds = targets.map(location => location.id);
      const locationKeys = targets.map(location =>
        makeLocationKey(location.building, location.zone_name, location.location_category)
      );
      const packageId = assignment.packageKey ? packageIds.get(assignment.packageKey) : null;
      const { rows: offers } = await client.query(
        `SELECT id FROM location_offers
         WHERE (location_id = ANY($1::uuid[]) OR location_key = ANY($2::text[]))
           AND ($3::uuid IS NULL OR package_id = $3)`,
        [targetIds, locationKeys, packageId]
      );
      if (!offers.length) {
        unlinkedDiscounts++;
        continue;
      }
      const values = buildValuesClause(offers.map(offer => ({
        offer_id: offer.id,
        discount_id: discountId
      })), ["offer_id", "discount_id"]);
      await client.query(
        `INSERT INTO location_offer_discounts (offer_id, discount_id)
         VALUES ${values.values} ON CONFLICT DO NOTHING`,
        values.params
      );
      offers.forEach(offer => touchedOfferIds.add(offer.id));
    }

    if (touchedOfferIds.size) {
      await refreshOfferDiscountText(client, Array.from(touchedOfferIds));
    }

    // Normalized availability links import se bane offers se bhi bhar dein:
    // location+package available hai, aur us package par discount hai.
    await client.query(
      `INSERT INTO location_packages (location_id, package_id)
       SELECT DISTINCT location_id, package_id FROM location_offers
       WHERE location_id IS NOT NULL AND package_id IS NOT NULL
       ON CONFLICT DO NOTHING`
    );
    await client.query(
      `INSERT INTO location_package_discounts (location_id, package_id, discount_id)
       SELECT DISTINCT lo.location_id, lo.package_id, lod.discount_id
       FROM location_offers lo
       JOIN location_offer_discounts lod ON lod.offer_id = lo.id
       WHERE lo.location_id IS NOT NULL AND lo.package_id IS NOT NULL
       ON CONFLICT DO NOTHING`
    );

    await client.query("COMMIT");
    const firstLocation = importedData.locations[0] || null;
    res.json({
      sheets: importedData.sheets,
      locations: { created: locationsCreated, updated: locationsUpdated },
      packages: { created: packagesCreated, updated: packagesUpdated },
      discounts: { created: discountsCreated, updated: discountsUpdated },
      assignments: { linked: assignmentsLinked, unmatched: unlinkedAssignments },
      unlinkedDiscounts,
      warnings: importedData.rowWarnings,
      firstLocation: firstLocation ? {
        building: firstLocation.building,
        zone_name: firstLocation.zoneName,
        location_category: firstLocation.category
      } : null,
      firstOfferLocation: firstLinkedLocation
    });
  } catch (error) {
    if (client) await client.query("ROLLBACK");
    res.status(error.code ? 500 : 400).json({ error: error.message });
  } finally {
    if (client) client.release();
  }
});

module.exports = router;
module.exports.parseWorkbook = parseWorkbook;

