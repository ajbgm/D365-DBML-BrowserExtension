const SYSTEM_FIELDS = new Set([
  "createdby", "createdon", "createdonbehalfby",
  "modifiedby", "modifiedon", "modifiedonbehalfby",
  "ownerid", "owningbusinessunit", "owningteam", "owninguser",
  "statecode", "statuscode", "versionnumber", "importsequencenumber",
  "overriddencreatedon", "timezoneruleversionnumber", "utcconversiontimezonecode"
]);

function sendToTab(tabId, payload) {
  return new Promise((resolve) => {
    chrome.tabs.sendMessage(tabId, payload, resolve);
  });
}

function mapDataverseTypeToDbml(attr) {
  const type = attr.AttributeType;
  const typeName = attr.AttributeTypeName?.Value || "";

  if (type === "Uniqueidentifier" || type === "Lookup" || type === "Customer" || type === "Owner") {
    return "uuid";
  }
  if (type === "DateTime") return "datetime";
  if (type === "Boolean") return "bool";
  if (type === "Integer" || type === "BigInt" || type === "Picklist" || type === "State" || type === "Status") {
    return "int";
  }
  if (type === "Decimal" || type === "Money") return "decimal";
  if (type === "Double") return "float";
  if (type === "Memo") return "text";
  if (type === "String") return "varchar";
  if (typeName === "MultiSelectPicklistType") return "varchar";

  return type.toLowerCase();
}

async function init() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  const select = document.getElementById("tableSelect");

  const ctx = await sendToTab(tab.id, { action: "GET_CURRENT_ENTITY" });
  if (!ctx?.orgUrl) {
    select.innerHTML = `<option value="">Open a Dynamics 365 tab first</option>`;
    return;
  }

  // Load all entities in the environment
  const res = await sendToTab(tab.id, {
    action: "FETCH_METADATA",
    endpoint: "EntityDefinitions?$select=LogicalName,SchemaName,DisplayName"
  });

  if (!res?.success) {
    select.innerHTML = `<option value="">Error loading tables</option>`;
    return;
  }

  const entities = res.data.value
    .map((e) => ({
      logicalName: e.LogicalName,
      schemaName: e.SchemaName,
      label: e.DisplayName?.UserLocalizedLabel?.Label || e.SchemaName
    }))
    .sort((a, b) => a.logicalName.localeCompare(b.logicalName));

  select.innerHTML = entities
    .map((e) => `<option value="${e.logicalName}">${e.label} (${e.logicalName})</option>`)
    .join("");

  if (ctx.entityName) {
    select.value = ctx.entityName;
  }
}

document.getElementById("btnGenerate").addEventListener("click", async () => {
  const output = document.getElementById("dbmlOutput");
  const logicalName = document.getElementById("tableSelect").value;
  const customOnly = document.getElementById("customOnly").checked;
  const useSchemaName = document.getElementById("useSchemaName").checked;

  if (!logicalName) return;
  output.value = "Fetching table metadata and relationships...";

  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });

  // 1. Fetch Entity + Attributes
  const entityRes = await sendToTab(tab.id, {
    action: "FETCH_METADATA",
    endpoint: `EntityDefinitions(LogicalName='${logicalName}')?$select=LogicalName,SchemaName,PrimaryIdAttribute&$expand=Attributes($select=LogicalName,SchemaName,AttributeType,AttributeTypeName,RequiredLevel,IsCustomAttribute,AttributeOf)`
  });

  // 2. Fetch Many-to-One Relationships (Lookups)
  const relRes = await sendToTab(tab.id, {
    action: "FETCH_METADATA",
    endpoint: `EntityDefinitions(LogicalName='${logicalName}')/ManyToOneRelationships?$select=ReferencingAttribute,ReferencedEntity,ReferencedAttribute`
  });

  if (!entityRes?.success) {
    output.value = `Error: ${entityRes?.error || "Failed to fetch entity metadata."}`;
    return;
  }

  const entity = entityRes.data;
  const pkLogicalName = entity.PrimaryIdAttribute;

  // Map lookup logicalName -> { targetTable, targetColumn }
  const lookupMap = {};
  if (relRes?.success) {
    for (const rel of relRes.data.value) {
      lookupMap[rel.ReferencingAttribute] = {
        targetTable: rel.ReferencedEntity,
        targetColumn: rel.ReferencedAttribute
      };
    }
  }

  const tableName = useSchemaName ? entity.SchemaName : entity.LogicalName;
  const lines = [`Table ${tableName} {`];

  const validAttrs = entity.Attributes
    // Filter out virtual/denormalized attributes (e.g., *name, *yominame, address1_composite)
    .filter((a) => !a.AttributeOf && a.AttributeType !== "Virtual")
    .filter((a) => {
      if (!customOnly) return true;
      return (
        a.LogicalName === pkLogicalName ||
        a.IsCustomAttribute ||
        Boolean(lookupMap[a.LogicalName])
      );
    })
    .sort((a, b) => {
      // Put Primary Key first
      if (a.LogicalName === pkLogicalName) return -1;
      if (b.LogicalName === pkLogicalName) return 1;
      return a.LogicalName.localeCompare(b.LogicalName);
    });

  for (const attr of validAttrs) {
    const colName = useSchemaName ? attr.SchemaName : attr.LogicalName;
    const dbmlType = mapDataverseTypeToDbml(attr);
    const settings = [];

    if (attr.LogicalName === pkLogicalName) {
      settings.push("pk");
    } else if (attr.RequiredLevel?.Value === "ApplicationRequired") {
      settings.push("not null");
    }

    if (lookupMap[attr.LogicalName]) {
      const ref = lookupMap[attr.LogicalName];
      settings.push(`ref: > ${ref.targetTable}.${ref.targetColumn}`);
    }

    const suffix = settings.length > 0 ? ` [${settings.join(", ")}]` : "";
    lines.push(`  ${colName} ${dbmlType}${suffix}`);
  }

  lines.push("}");
  output.value = lines.join("\n");
});

document.getElementById("btnCopy").addEventListener("click", () => {
  const output = document.getElementById("dbmlOutput");
  navigator.clipboard.writeText(output.value);
});

init();