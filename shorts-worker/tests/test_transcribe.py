from fgshorts.transcribe import Word, respell, sentences


def test_script_spellings_win():
    words = [Word(0, 0.3, " of"), Word(0.3, 0.8, " Manhatten,"), Word(0.9, 1.2, " Louis"), Word(1.2, 1.6, " Vitton"), Word(1.6, 1.8, " bag.")]
    fixed = respell(words, "On the sidewalks of Manhattan you can buy a fake Rolex, Louis Vuitton bag or Prada sunglasses.")
    assert [w.text for w in fixed] == ["of", "Manhattan,", "Louis", "Vuitton", "bag."]


def test_sentences_split_on_punctuation_and_pauses():
    words = [Word(0, 0.5, "This"), Word(0.5, 0.9, "is"), Word(0.9, 1.5, "Canal"), Word(1.5, 2.0, "Street."),
             Word(2.1, 2.4, "On"), Word(2.4, 2.8, "a"), Word(4.0, 4.4, "busy"), Word(4.4, 4.9, "day")]
    assert sentences(words) == [
        {"t0": 0, "t1": 2.0, "text": "This is Canal Street."},
        {"t0": 2.1, "t1": 2.8, "text": "On a"},
        {"t0": 4.0, "t1": 4.9, "text": "busy day"},
    ]
