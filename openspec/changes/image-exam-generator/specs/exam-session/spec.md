# exam-session Specification

## Purpose

Let a learner take a persisted image exam: start an attempt, answer per item mode, get a graded result, review items, and retake without altering it. Covers listing, written (AI-graded) and test (auto-graded) flows, history, and limits.

## Requirements

### Requirement: List, Open, and Start an Attempt

The system MUST list the owner's exams, allow opening, and start a new attempt on request; attempts SHALL be owner-scoped.

#### Scenario: Start on owned exam

- GIVEN a learner owns a persisted exam
- WHEN they start an attempt
- THEN a new attempt is created with items presented

#### Scenario: Non-owner blocked

- GIVEN an exam owned by another learner
- WHEN they open it
- THEN access is denied and no attempt is created

### Requirement: Written Mode Presents Image Only

In `written` mode the system MUST show ONLY the item image with a localized explain instruction and MUST NOT show a text question.

#### Scenario: Written front

- GIVEN a `written`-mode attempt
- WHEN an item is shown
- THEN only the image and a localized instruction appear
- AND no text question is shown

### Requirement: Written Answer Is AI-Graded Against Reference

The system MUST accept a bounded free-text explanation, grade it with AI vision against the item image and stored reference, and return a score, nuance, and improvement points.

#### Scenario: Answer graded

- GIVEN a written item and in-bounds explanation
- WHEN submitted
- THEN grading returns a score, nuance, and improvement points

#### Scenario: Bad bounds rejected

- GIVEN an empty or over-length explanation
- WHEN submitted
- THEN a validation error returns and the attempt is unchanged

### Requirement: Written Grading Failure Preserves the Attempt

If grading fails, the system MUST report it and MUST NOT record a partial or fabricated grade, leaving the attempt usable.

#### Scenario: Grading unavailable

- GIVEN a submitted answer and a failing grading dependency
- WHEN grading runs
- THEN no grade is recorded for that item
- AND the learner is told to retry

### Requirement: Test Mode Presents Image, Question, and Options

In `test` mode the system MUST display the item image, question, and options.

#### Scenario: Test front

- GIVEN a `test`-mode attempt
- WHEN an item is shown
- THEN the image, question, and options are displayed

### Requirement: Test Answers Are Auto-Graded from the Stored Key

The system MUST record the selected option and grade it deterministically against the stored key.

#### Scenario: Correct option

- GIVEN a test item with one correct option
- WHEN the learner selects it
- THEN the item is marked correct from the stored key

#### Scenario: Incorrect option

- GIVEN a test item
- WHEN a non-correct option is selected
- THEN it is marked incorrect and the correct option is kept

### Requirement: Overall Result and Per-Item Review

On submission the system MUST compute an overall result and render a per-item review of the learner's answer, correctness or score, correct answer, and feedback; answers and keys MUST stay hidden until review.

#### Scenario: Review after submission

- GIVEN an attempt with all items answered
- WHEN submitted
- THEN an overall result is computed
- AND each item shows the learner's answer, correctness or score, correct answer, and feedback

#### Scenario: Hidden before submission

- GIVEN an in-progress attempt
- WHEN an item is viewed
- THEN no reference explanation or answer key is shown

### Requirement: Attempt Persistence and Retake

The system MUST persist each attempt with answers and grades, expose attempt history, and create a new attempt on retake without mutating items.

#### Scenario: Retake

- GIVEN a completed attempt
- WHEN the learner retakes the exam
- THEN a new attempt is created with unmodified items
- AND the prior attempt stays in history

### Requirement: Ownership, Answer Bounds, and Grading Limits

The system MUST restrict sessions and history to the owner, bound answer count and size per attempt, and enforce per-user grading limits.

#### Scenario: Grading limit exceeded

- GIVEN a learner reached their grading limit
- WHEN they submit another written answer
- THEN a quota error returns and the attempt is preserved

#### Scenario: Unauthorized history

- GIVEN an exam owned by another learner
- WHEN its attempt history is requested
- THEN access is denied
