const assert = require("node:assert/strict");
const { splitText } = require("../src/narration");

const list = splitText("Ingredients:\n• 2 cups flour\n• 1 cup milk\n• 2 eggs\n\nInstructions:\nMix the flour and milk.\nBake until golden.");
assert.ok(list.length >= 5, "Expected separate narration blocks for list items and instructions");
assert.equal(list[0].text, "Ingredients:");
assert.equal(list[0].pauseAfter, 0.24, "Single line breaks should create a short pause");
assert.equal(list[3].text, "2 eggs");
assert.equal(list[3].pauseAfter, 0.48, "A blank line should create a longer paragraph pause");
assert.equal(list[4].text, "Instructions:");
assert.equal(list[4].pauseAfter, 0.24, "A heading followed by an instruction line should have a short pause");
assert.equal(list[5].pauseAfter, 0.24, "Instruction line breaks should create a short pause");

const paragraphs = splitText("First paragraph.\n\nSecond paragraph.");
assert.equal(paragraphs.length, 2);
assert.equal(paragraphs[0].pauseAfter, 0.48, "Blank lines should create a longer paragraph pause");
assert.equal(paragraphs[1].pauseAfter, 0, "The final block should not add trailing silence");

const singleLine = splitText("One sentence. Another sentence.");
assert.equal(singleLine.length, 1);
assert.equal(singleLine[0].pauseAfter, 0);
console.log("Narration pause tests passed.");
