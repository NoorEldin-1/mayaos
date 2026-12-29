import { isEan, matchColumns, namesOf, NO_WORDS, profile, type Vocabulary } from "../src/shared/column-match";
import { COLUMNS, HIDDEN, LABELS, REQUIRED } from "../src/shared/file-columns";
import { choiceOf, csvGrid, dayText, levelSeparator, levelsOf, listOf, numberOf, oneOf, plain, readSheet, WHOLE, yesNo } from "../src/shared/sheet";

/** What people type in a spreadsheet. The browser and the server read it with these same functions. */
describe("Reading a file", () => {
  describe("the cells", () => {
    it.each([
      ["commas", "a,b\n1,2", [["a", "b"], ["1", "2"]]], ["semicolons, from Excel in Europe", "a;b\n1,5;2", [["a", "b"], ["1,5", "2"]]], ["tabs", "a\tb\r\n1\t2\r\n", [["a", "b"], ["1", "2"]]],
      ["quotes with commas, quotes and lines in them", 'a,b\n"x, ""y""","1\n2"', [["a", "b"], ['x, "y"', "1\n2"]]], ["the mark of Excel and old line ends", "\ufeffa,b\r1,2", [["a", "b"], ["1", "2"]]], ["nothing", "", []],
    ])("%s", (_, text, grid) => expect(csvGrid(text)).toEqual(grid));

    it("empty lines are left out, and each row still knows its line", () => {
      const sheet = readSheet("name,,price,\nA,,1,\n,,,\nB,x,2,\n");
      expect(sheet.headers).toEqual(["name", "(2)", "price"]);
      expect(sheet.rows).toEqual([{ name: "A", "(2)": "", price: "1" }, { name: "B", "(2)": "x", price: "2" }]);
      expect(sheet.lines).toEqual([2, 4]);
    });

    it("two columns of one name are two columns, and our own mark before a plus is taken off", () => {
      expect(readSheet(`tag,tag,phone\na,b,'+201001234567`)).toMatchObject({ headers: ["tag", "tag (2)", "phone"], rows: [{ tag: "a", "tag (2)": "b", phone: "+201001234567" }] });
      expect(readSheet("only,a,header").rows).toEqual([]);
    });
  });

  describe("numbers", () => {
    it.each([
      ["1455", 1455], ["1455.50", 1455.5], ["1455$", 1455], ["$1455", 1455], ["1455 $", 1455], ["1455﷼", 1455], ["1455 ر.س", 1455], ["1455 SAR", 1455], ["USD 1,234.56", 1234.56], ["1,234", 1234], ["1,234.56", 1234.56], ["12,345,678", 12345678], ["1 234 567", 1234567],
      ["1.234,56", 1234.56], ["1,23", 1.23], ["1.234.567", 1234567], ["١٤٥٥", 1455], ["١٬٢٣٤٫٥٦", 1234.56], ["-250", -250], ["(250)", -250], [".50", 0.5], ["0", 0], ["  1455  ", 1455],
    ])("%s is a number", (typed, n) => expect(numberOf(typed)).toBe(n));
    it.each(["145 5", "1,23,456", "12345,678,9", "free", "12 apples", "12abc", "-", "", "   ", "1.2.3,4,5", "1455.", ",."])("%j is refused instead of guessed", (typed) => expect(numberOf(typed)).toBeNull());
    it("an empty cell is not zero", () => expect([numberOf(null), numberOf("0")]).toEqual([null, 0]));
  });

  describe("words of a closed list", () => {
    const states = ["active", "inactive"] as const;
    it.each([["inactive", "inactive"], ["Inactive", "inactive"], ["ACTIVE", "active"], ["InActive", "inactive"], ["In-Active", "inactive"], ["In Active", "inactive"], ["in_active", "inactive"], ["  Active  ", "active"], ["Enabled", "active"], ["ARCHIVED", "inactive"]])("%s", (typed, meant) => {
      expect(oneOf(typed, states, { enabled: "active", archived: "inactive" })).toBe(meant);
    });
    it.each(["", null, "   ", "pending", "activated", "---"])("%j means none of them", (typed) => expect(oneOf(typed, states)).toBeNull());
    it("reaches the names nobody types exactly, and never leaves the list", () => {
      expect(["Google Meet", "google-meet", "Teams"].map((v) => oneOf(v, ["zoom", "google_meet", "teams"]))).toEqual(["google_meet", "google_meet", "teams"]);
      expect([oneOf("E-Book", ["course", "ebook"]), oneOf("Download Link", ["download_link"])]).toEqual(["ebook", "download_link"]);
      expect(oneOf("enabled", ["live"], { enabled: "active" })).toBeNull();
    });
    it("Arabic stays, in every spelling", () => {
      expect(oneOf("نشط", states, { نشط: "active" })).toBe("active");
      expect(plain("غير نشط")).toBe("غيرنشط");
      expect(plain("الأسم")).toBe(plain("الاسم"));
    });

    const options = [{ value: "walnut", label: { en: "Walnut", ar: "جوز" } }, { value: "space_grey", label: { en: "Space Grey", ar: "" } }, { value: "retired", label: { en: "Retired", ar: "" }, archived: true }];
    it("a choice is known by its value and by its name in both languages", () => {
      expect(["walnut", "Walnut", "جوز", "Space Grey", "space grey"].map((v) => choiceOf(v, options))).toEqual(["walnut", "walnut", "walnut", "space_grey", "space_grey"]);
      expect([choiceOf("Retired", options), choiceOf("red", options), choiceOf("", options), choiceOf("walnut", null)]).toEqual([null, null, null, null]);
    });
    it.each([["1", true], ["TRUE", true], ["Yes", true], ["y", true], ["On", true], ["نعم", true], ["✓", true], ["0", false], ["False", false], ["NO", false], ["n", false], ["لا", false], ["✗", false], ["", null], [null, null], ["maybe", null]])("%j is %j", (typed, said) => expect(yesNo(typed)).toBe(said));
  });

  describe("several values in one cell", () => {
    it.each([
      ["a|b|c", ["a", "b", "c"]], ["a,b,c", ["a", "b", "c"]], ["sellphones, tellcome, iphone", ["sellphones", "tellcome", "iphone"]], ["a;b", ["a", "b"]], ["أحمر،أزرق", ["أحمر", "أزرق"]], ["أحمر؛أزرق", ["أحمر", "أزرق"]], ["red\nblue", ["red", "blue"]], ["a, b|c;d", ["a", "b", "c", "d"]],
      ["a,,,b", ["a", "b"]], ["a,b,", ["a", "b"]], ["red", ["red"]], ["", []], ["   ", []],
    ])("%j", (typed, values) => expect(listOf(typed)).toEqual(values));
    it.each(["new-arrival", "discontinued-line", "ready-to-wear", "T-Shirts", "google_meet", "space_grey", "e-book"])("%s stays one word", (typed) => expect(listOf(typed)).toEqual([typed]));
    it("a separator somebody picked is the only one", () => {
      expect([listOf("new-arrival", "-"), listOf("a - b", "-"), listOf("a_b", "_"), listOf("a,b", "-"), listOf("Bag of 100, Black", WHOLE)]).toEqual([["new", "arrival"], ["a", "b"], ["a", "b"], ["a,b"], ["Bag of 100, Black"]]);
    });
    it("the levels of a category", () => {
      expect([levelsOf("A / B"), levelsOf("A>B"), levelsOf("TV/Audio › Screens"), levelsOf("Phones - iPhone", " - "), levelsOf("T-Shirts"), levelsOf("Bags / Purses", WHOLE)]).toEqual([["A", "B"], ["A", "B"], ["TV/Audio", "Screens"], ["Phones", "iPhone"], ["T-Shirts"], ["Bags / Purses"]]);
      expect([levelSeparator(["Phones - iPhone", "Phones - Samsung", "Pens"]), levelSeparator(["Pens - Blue", "Paper", "Ink"]), levelSeparator(["A | B"]), levelSeparator(["A / B - C"]), levelSeparator([])]).toEqual([" - ", null, " | ", null, null]);
    });
    it.each([["31/12/2026", "2026-12-31"], ["12/31/2026", "2026-12-31"], ["1.2.2026", "2026-02-01"], ["2026-12-31T10:00", "2026-12-31"], ["٣١/١٢/٢٠٢٦", "2026-12-31"], ["31/02/2026", null], ["soon", null], ["", null]])("the day %j", (typed, day) => expect(dayText(typed)).toBe(day));
  });
});

describe("Which column is which field", () => {
  const fields = COLUMNS.product.filter((c) => !HIDDEN.includes(c));
  const match = (table: Record<string, string[]>, over: Partial<Parameters<typeof matchColumns>[0]> = {}) => {
    const headers = Object.keys(table);
    const rows = Array.from({ length: Math.max(...Object.values(table).map((v) => v.length)) }, (_, i) => Object.fromEntries(headers.map((h) => [h, table[h][i] ?? ""])));
    return matchColumns({ headers, rows, fields, ...over });
  };
  const chosen = (found: ReturnType<typeof match>) => Object.fromEntries(Object.entries(found).map(([h, s]) => [h, s?.field ?? null]));

  it("every column has a name in both languages, and what is required is one of them", () => {
    for (const [kind, columns] of Object.entries(COLUMNS)) {
      for (const c of columns) if (!HIDDEN.includes(c)) expect([c, LABELS[c]?.length]).toEqual([c, 2]);
      expect(REQUIRED[kind as keyof typeof REQUIRED].every((r) => (columns as readonly string[]).includes(r))).toBe(true);
    }
  });

  it("knows its own words, those of other systems, and Arabic", () => {
    expect(chosen(match({ "Item name": ["Chair", "Desk"], "Selling price": ["10.5", "20"], QTY: ["1", "2"], "Reorder Point": ["1", "1"], UPC: ["6281000110010"] }))).toEqual({ "Item name": "name", "Selling price": "price", QTY: "balance", "Reorder Point": "minStock", UPC: "barcode" });
    expect(chosen(match({ "اسم المنتج": ["كرسي", "مكتب"], السعر: ["١٠", "٢٠"], الكمية: ["1", "2"], التصنيف: ["أثاث", "أثاث"], المستودع: ["MAIN", "MAIN"], الرف: ["A-1", "A-2"] }))).toEqual({ "اسم المنتج": "name", السعر: "price", الكمية: "balance", التصنيف: "categoryPath", المستودع: "warehouseCode", الرف: "bin" });
  });

  it("a field is taken once, by the column that fits it best, wherever that stands", () => {
    const found = match({ "Cost center": ["1", "2"], Cost: ["5.5", "6.5"], name: ["A", "B"] });
    expect(found.Cost?.field).toBe("cost");
    expect(found["Cost center"]?.field).not.toBe("cost");
    expect(new Set(Object.values(found).flatMap((s) => s?.field ?? [])).size).toBe(Object.values(found).filter(Boolean).length);
  });

  it("a name whose cells say something else is shown to be checked", () => {
    const { Price } = match({ Price: ["blue", "red", "green"], name: ["A", "B", "C"] });
    expect(Price).toMatchObject({ field: "price", source: "name", sure: false, check: true });
  });

  it("cells speak for a column whose name says nothing", () => {
    expect(match({ "Col C": ["6281000110010", "4006381333931"] })["Col C"]).toMatchObject({ field: "barcode", source: "values", sure: true, reason: { code: "looks", what: "barcodes" } });
    const known: Vocabulary = { ...NO_WORDS, warehouses: ["MAIN", "DEPOT"], tags: ["clearance", "fragile"] };
    const found = match({ X1: ["MAIN", "DEPOT", "main"], X2: ["clearance|fragile", "fragile", "clearance"] }, { known });
    expect(found.X1).toMatchObject({ field: "warehouseCode", reason: { code: "known", what: "warehouses", hits: 3, of: 3 } });
    expect(found.X2).toMatchObject({ field: "tags" });
    // Whole numbers can be anything, so nothing is said about them.
    expect(match({ Zed: ["1", "2", "3"] }).Zed).toBeNull();
  });

  it("what was confirmed before comes first, also that a column is left out", () => {
    const found = match({ Ref: ["A-1", "A-2"], Internal: ["x", "y"], Old: ["1", "2"] }, { memory: { ref: "barcode", internal: "", old: "a_field_that_is_gone" } });
    expect(found.Ref).toMatchObject({ field: "barcode", source: "memory" });
    expect(found.Internal).toMatchObject({ field: "", source: "memory" });
    expect(found.Old?.source).not.toBe("memory");
  });

  it("a field of the workspace is known by its key, its names and its choices", () => {
    const own = { fields: [...fields, "colour"], types: { colour: "select" }, labels: { colour: ["Colour", "اللون"] }, known: { ...NO_WORDS, options: { colour: ["walnut", "black", "جوز"] } } };
    expect(match({ اللون: ["جوز", "black"] }, own)["اللون"]).toMatchObject({ field: "colour", source: "name" });
    expect(match({ Color: ["walnut", "black"] }, own).Color?.field).toBe("colour");
    expect(match({ Finish: ["walnut", "Black"] }, own).Finish).toMatchObject({ field: "colour", source: "values" });
  });

  it("our own export is read back without a question", () => {
    const row: Record<string, string> = { sku: "CHR-001", name: "Oak Chair", kind: "physical", categoryPath: "Furniture › Seating", tags: "clearance", description: "Solid oak", price: "250", cost: "120", taxRate: "14", currency: "SAR", uom: "unit", balance: "10", minStock: "3", stockStatus: "in_stock", warehouseCode: "MAIN", bin: "A-1", barcode: "6281000110010", dtype: "", delivery: "", deliveryValue: "", sold: "0", imageUrl: "", status: "active", updatedAt: "2026-12-30T10:00:00.000Z" };
    const found = chosen(match(Object.fromEntries(Object.entries(row).map(([k, v]) => [k, [v]]))));
    for (const key of Object.keys(row)) expect([key, found[key]]).toEqual([key, (fields as string[]).includes(key) ? key : null]);
    const services = matchColumns({ headers: ["name", "category", "type", "employee"], rows: [{ name: "Visit", category: "offline", type: "onsite", employee: "Sara" }], fields: COLUMNS.service.filter((c) => !HIDDEN.includes(c)) });
    expect([services.type?.field, services.category]).toEqual(["type", null]);
  });

  it("small things", () => {
    expect([isEan("6281000110010"), isEan("6281000110018"), isEan("12345")]).toEqual([true, false, false]);
    expect(namesOf("id", fields, {}).size).toBe(0);
    expect(profile([]).filled).toBe(0);
  });
});
