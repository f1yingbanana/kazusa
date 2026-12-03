/** Words too common to search by: never a search word, nor a typo target. */
export const STOPWORDS = new Set(
  (
    "the a an and or but if then than that this these those to of in on at for from by with " +
    "about into over under is are was were be been being am do does did done have has had " +
    "having it its i me my mine you your yours he him his she her hers we us our they them " +
    "their not no yes so too very just can could will would shall should may might must " +
    "what which who whom when where why how all any some more most other such only own same " +
    "there here out up down off again once also still even really like get got go going went " +
    "come came know think thought want say said tell told see saw look today tomorrow yesterday " +
    "now hey hi hello ok okay please thanks thank make made take took good one two way ever"
  ).split(" "),
);

/**
 * Ordinary words that are also names. Names are recognized as names, so these
 * never count as search words, and one counts as a name only capitalized
 * mid-sentence. Generic on purpose; a world's own aliases are never filtered.
 */
export const NAME_LIKE_WORDS = new Set(
  (
    "hope faith grace joy may june april august will mark bill rob sue pat art " +
    "rose lily ivy dawn eve summer autumn iris hazel amber ruby pearl jade " +
    "hunter mason parker cooper taylor carter fisher baker miller smith " +
    "drew chase grant lance jack frank earl dean major sage wren robin hare " +
    "fox wolf bear hawk"
  ).split(" "),
);
