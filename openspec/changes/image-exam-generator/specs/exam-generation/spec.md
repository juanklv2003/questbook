# exam-generation Specification

## Purpose

Create an "image exam" library item from PDF-embedded figures, scanned or text-less PDF pages rendered as images, and standalone image uploads. Each selected image becomes an exam item with a generation-time answer key, persisted atomically and owned by its creator.

## Requirements

### Requirement: Exam Creation from Multiple Sources

The system MUST accept PDF-only, images-only, or mixed sources in one exam. The interaction mode SHALL be chosen at creation and MUST remain immutable.

#### Scenario: Mixed sources

- GIVEN a learner starts a new image exam in `test` mode
- WHEN they add one PDF with figures and two standalone images
- THEN all eligible images across both source kinds form the exam
- AND the mode is stored immutably

#### Scenario: Mode immutable

- GIVEN an exam created in `written` mode
- WHEN an edit or retake is requested
- THEN changing the mode is rejected

### Requirement: Image Extraction and Selection

The system MUST extract embedded PDF figures, render scanned or text-less PDF pages as images, and accept standalone jpg/png/webp images. It MUST skip any input yielding no eligible image and report the skipped count.

#### Scenario: Scanned page used

- GIVEN a PDF page with only a scanned image and no extractable text
- WHEN the exam is generated
- THEN that page is rendered and used as an item source

#### Scenario: Skipped pages reported

- GIVEN a PDF where some pages yield no eligible image
- WHEN generation succeeds with at least one image
- THEN the result reports the skipped count

### Requirement: No Eligible Image Fails Cleanly

If no eligible image is found, creation MUST fail with a clear error and MUST NOT persist a partial exam.

#### Scenario: No eligible image

- GIVEN sources with no eligible image
- WHEN the learner submits creation
- THEN creation fails with a clear error
- AND nothing is persisted

### Requirement: Image Validation and Item Bounds

The system MUST validate each image's type and size and MUST enforce a maximum total item count, rejecting violations.

#### Scenario: Unsupported type

- GIVEN a standalone file that is not jpg, png, or webp
- WHEN the learner submits
- THEN a validation error is returned and nothing is persisted

#### Scenario: Over item bound

- GIVEN sources producing more items than the maximum
- WHEN the learner submits
- THEN creation is rejected with a limit error

### Requirement: One Item per Image with Mode-Specific Shape

The system MUST generate exactly one item per selected image. `written` items SHALL hold the image and a stored reference explanation. `test` items SHALL hold the image, a question, and options with exactly one correct option.

#### Scenario: Written shape

- GIVEN a `written`-mode generation with three images
- WHEN generation completes
- THEN three items exist, each with its image and reference explanation

#### Scenario: Test shape

- GIVEN a `test`-mode generation
- WHEN an item is produced
- THEN it has the image, a question, and options with one correct option

### Requirement: Atomic Persistence and Ownership

The system MUST persist the exam and all items atomically and assign ownership to the creating learner. A persistence failure MUST leave no partial exam.

#### Scenario: Atomic save

- GIVEN all items generated successfully
- WHEN persistence runs
- THEN the exam and every item save together or none do
- AND the exam is owned by its creator

### Requirement: Generation Failure Leaves No Partial Exam

On quota exhaustion, model saturation, or invalid model output, the system MUST NOT persist a partial exam and MUST surface the failure.

#### Scenario: Quota exhausted

- GIVEN generation hits AI quota exhaustion
- WHEN the failure is detected
- THEN nothing is persisted
- AND the learner receives a failure message

### Requirement: Authorized Image Access Only

Exam images MUST be readable only by the owner and MUST NOT be publicly enumerable.

#### Scenario: Non-owner denied

- GIVEN an exam owned by one learner
- WHEN another learner requests its image
- THEN the request is rejected as unauthorized
