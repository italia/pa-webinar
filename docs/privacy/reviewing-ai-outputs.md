# Reviewing AI outputs

This guide is for the organizers and administrators who check the transcript,
summary, translations and dubbing of an event before the public sees them. It
says what the AI gets wrong, what to look at in each output, and what to do
when something is wrong. It is also a short introduction to what these
systems are, for the AI literacy that an administration owes its staff
([AI compliance profile](ai-compliance.md)).

## What you are approving

- With **AI outputs require approval** on (the default), an output reaches
  the public only after you approve it, and only once the event publishes its
  video or transcript ([Human review](../POSTPROD.md#human-review)).
- You approve the content you see. If anything changes it afterwards (a new
  run, a correction, a regeneration after a removal) the approval goes and
  the public sees no version until someone approves again. One exception:
  erasing a person's sentences from a transcript built from captions keeps
  the approval, because it only takes text out of what was approved.
- Each output has its own approval: you can publish the Italian subtitles and
  leave the French ones unapproved.
- Your account is recorded with each approval; an approval made with the
  instance key records none.

**Approve all** approves every output of the recording at once. Use it only
after you have read each one.

## How these systems get things wrong

- **Speech recognition** writes what it hears as the most likely words. It
  misses on names, acronyms, numbers, technical terms, accents, dialect,
  people speaking over each other and bad microphones. Its mistakes are
  usually plausible words, so they are easy to read past.
- **Speaker separation** guesses who spoke from the sound of the voices. Two
  similar voices can merge, one person can split in two, and a short reply
  can land on the wrong speaker. It does not know names: staff give them.
- **The language model** that writes summaries and translations produces
  fluent text that sounds right. It can state as decided what was only
  proposed, attach a statement to the wrong person, drop a "not", round or
  invent a number, or add something that nobody said.
- **Speech synthesis** reads the translated subtitles with voices that do not
  belong to the speakers, and can mispronounce names.

The video is the authoritative source. When an output and the video
disagree, the video is right.

## What to check

### Transcript

- **Names** of people, offices and organizations, spelled as they spell
  them. The glossary fixes recurring ones for future runs
  ([Glossary](../POSTPROD.md#glossary)).
- **Speakers**: each speaker label has the right name, and the segments of
  quick exchanges sit with the right person.
- **Numbers**: amounts, percentages, dates, article and law numbers.
- **Terms and acronyms** of the subject.
- **What should not be there**: something said off the record, or a person
  who asked not to appear ([Removal from a recording](../POSTPROD.md#removal-from-a-recording)).

Listen to the video where the text reads oddly, rather than guessing.

### Summary

- **Decisions**: each one was actually taken, not just discussed or
  proposed.
- **Actions**: the owner and the date are the ones said.
- **Attributions**: a position is given to the person who held it.
- **Numbers and names**, as in the transcript.
- **Nothing added**: every statement can be found in the event. The summary
  never reads the chat, so a statement that only appears there does not
  belong in it.
- **Balance**: a long intervention is not reduced to a line while a short
  one fills a paragraph.

### Translations and subtitles

- **Names** are not translated, and titles of offices use the official name
  in that language where one exists.
- **Numbers and dates** keep their value; formats follow the language.
- **Negations and conditions** ("not", "unless", "only if") survive.
- **Meaning, not words**: an idiom translated literally misleads.
- If you do not read the language, ask someone who does, or leave it
  unapproved.

A translated summary can be corrected in the summary editor. A translated
subtitle track cannot be edited: if it is wrong, leave it unapproved, and the
public does not see that language.

### Dubbing

Listen to a sample of each language: the voice is the right language, names
are recognizable, and nothing is cut. Dubbing follows its translated
subtitles, so a wrong translation is a wrong dub.

## When something is wrong

- **Correct** the transcript, speaker names or summary in their editors,
  then approve. Corrections do not reach the translations, the summary or
  the dubbing already produced: check those on their own.
- **Leave unapproved** what you cannot correct.
- **Withdraw approval** of an output already public that turns out wrong:
  the public stops seeing it at once.
- **Do not run the pipeline again** after correcting: a new run replaces the
  corrections.
- **Tell the administrator** when the same error comes back, when an output
  holds something harmful, or when a person's data is involved
  ([Incident response](../operations/incident-response.md#the-ai-pipeline-publishes-wrong-or-harmful-content)).

Do not paste transcripts or summaries into AI services outside the
installation to check them: the texts hold personal data, and the platform
keeps them inside on purpose.

## Related pages

- [AI compliance profile](ai-compliance.md)
- [AI post-production: administration](../POSTPROD.md#administration)
- [Quality indicators](../POSTPROD.md#quality-indicators)
- [Recordings, voice data and AI outputs](recordings-and-ai.md)
