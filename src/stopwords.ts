import fs from "fs";
import path from "path";

interface StopWords {
  stopWordCount: number;
  stopWords: string[];
  wordCount: number;
}

const cache: { [key: string]: string[] } = {};

const candiateWords = (strippedInput: string): string[] => {
  return strippedInput.split(" ");
};

const getFilePath = (lang: string) => {
  return path.resolve(__dirname, `../data/stopwords/stopwords-${lang}.txt`);
};

const removePunctuation = (content: string) => {
  return content.replace(/[|@<>[\]"'.,-/#?!$%^&*+;:{}=\-_`~()]/g, "");
};

const stopwords = (content: string, lang = "en"): StopWords => {
  // Only bundled two-letter language codes can select a file or a cache key.
  const language =
    /^[a-z]{2}$/.test(lang) && fs.existsSync(getFilePath(lang)) ? lang : "en";
  let stopWords: string[];

  if (Object.prototype.hasOwnProperty.call(cache, language)) {
    stopWords = cache[language];
  } else {
    stopWords = fs
      .readFileSync(getFilePath(language))
      .toString()
      .split("\n")
      .filter((str) => {
        return str.length > 0;
      });
    cache[language] = stopWords;
  }

  const strippedInput = removePunctuation(content);
  const words = candiateWords(strippedInput);
  const overlappingStopwords: string[] = [];
  let count = 0;

  words.forEach((word) => {
    count++;
    if (stopWords.indexOf(word.toLowerCase()) > -1) {
      overlappingStopwords.push(word.toLowerCase());
    }
  });

  return {
    stopWordCount: overlappingStopwords.length,
    stopWords: overlappingStopwords,
    wordCount: count,
  };
};

export default stopwords;
