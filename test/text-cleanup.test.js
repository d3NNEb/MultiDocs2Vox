const assert = require("node:assert/strict");
const { cleanNarrationText } = require("../src/text-cleanup");

const cleaned = cleanNarrationText([
  "# Chapter One",
  "• First item",
  "▪ Second item",
  "**Bold words** and *italic words*.",
  "The expression x^2 is an exponent.",
  "A stray ^ should not be spoken.",
  "*****",
  "Normal punctuation remains: hello, world!"
].join("\n"));

assert.match(cleaned, /Chapter One/);
assert.match(cleaned, /First item/);
assert.match(cleaned, /Second item/);
assert.match(cleaned, /Bold words and italic words\./);
assert.match(cleaned, /x to the power of 2/);
assert.doesNotMatch(cleaned, /[•▪^]/u);
assert.doesNotMatch(cleaned, /\*\*/u);
assert.match(cleaned, /Normal punctuation remains: hello, world!/);

const recipe = cleanNarrationText([
  "5 egg yolks",
  "½ tsp. salt",
  "3 tbsp. sugar",
  "8 oz. sour cream",
  "2 ½ cups flour",
  "Heat oil to 300° in electric frying pan."
].join("\n"));
assert.match(recipe, /one half teaspoon salt/i);
assert.match(recipe, /3 tablespoons sugar/i);
assert.match(recipe, /8 ounces sour cream/i);
assert.match(recipe, /2 and one half cups flour/i);
assert.match(recipe, /300 degrees/i);
assert.doesNotMatch(recipe, /½|°|\btsp\.?|\btbsp\.?|\boz\.?/i);

console.log("Narration cleanup tests passed.");
